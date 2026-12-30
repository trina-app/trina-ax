import { confidentialChat, localTool } from "../safe-ops/confidential"
// The tools of one turn besides the six file tools: B's remember / forget / ask_user / connect_service / set_title and the browser pane tools
// (desktop window only), plus whatever other components registered in ctx.services.turnTools (C: make_file,
// share_file, artifact, web_fetch). Served over the same MCP connection as the file tools (mcp__team__<name>).
import { askerMessageId, askerSpec } from './asked-in'
import { trashHint } from './trash-hint'
import { isReservedPlace, parsePlace, type Place } from '@mycel/shared/places'
import { chatKindOf, chatPlaces } from './place-ctx'
import { chatFilesOf } from './chat-files'
import { PLACE_WORDS } from '../files/places'
import { syncPlaceFor } from '../sync/place'
import { PLACE_PRODUCE_TOOLS } from '../files/place-output'
import { isFreeRoam } from '../app-config'
import { freeRoamToolCallRefused, freeRoamToolFenced } from '../demo/guard'
import { stampOutputOf } from '../tools/stamp-pdf'
import { commentDocxOutput } from '../tools/comment-docx'
import { editOfficeOutput } from '../tools/edit-office'
import { chatFileOffered, chatFileTool, chatPlaceHooks, restoreChatFileTool, saveChatFileTool } from './chat-file-tool'
import { answerCommentsOff, answerCommentsTool } from './answer-comments'
import path from 'node:path'
import { z } from 'zod'
import { sensitiveName } from '@mycel/shared/sensitive-sites'
import { askQuestionsText, type AskQuestion, AskUserInput, TodoWriteInput, ConnectServiceInput, EDIT_FILES_DESCRIPTION, EDIT_FILES_TOOL, EditFilesInput, FILE_TOOLS, FindSkillsInput, ForgetInput, MoveSkillInput, RememberInput, SetTitleInput, SkillInput, uuidv7, BROWSER_BRIDGE_VERSION } from '@mycel/shared'
import { MEMORY_TEXT_MAX } from '@mycel/shared/api'
import type { BrowserResult, BrowserToolName, ConfirmDetail, Locale, Step, TurnRequest } from '@mycel/shared/api'
import type { McpContent, TurnToolSet } from '../turns'
import type { ToolCard, TurnTool, TurnToolContext, TurnToolResult } from '../services'
import { newId } from '../db'
import { PANE_TOOLS, scriptsOf, urlsOf } from '../realtime/browser-tools'
import { BatchResume } from '../realtime/browser-batch'
import { guardedBrowserCall, guardSummary, KEY_CHECK_READ, type BrowserCall } from './browser-keys'
import { CAPTURE_KEY_DESCRIPTION, CAPTURE_KEY_SCHEMA, CAPTURE_KEY_TOOL, candidatesIn, capturedText, existingVault, keyVault, pick } from './captured-keys'
import { ownRecentMessages, secretsGiven, typedValues } from './typed-secrets'
import { attachedStepLabel, BUSY_TEXT, oldAppResult, prepareBrowserUpload, uploadSummary, type UploadFileReady } from './browser-upload'
import { browserUrl, isPrivateHost, staticPrivateHost } from '../realtime/private-net'
import { cleanMemoryText, MEMORY_ITEM_MAX, MEMORY_NOT_FROM_INSTRUCTIONS, memoryLines, neutralizeTags, skillBlock, SKILL_TOOL_LIMIT } from './prompt'
import { asksToRemember, pageFromHistory, AUTO_TEXT_MAX, autoMemoryOn, firstAutoMemory, fold, nearDuplicate, secretIn } from './auto-memory'
import { isGroupSkill, isPersonalSkill, isProjectSkill, listSkills, ownPersonalSkill, readSkill, sameSkillName, skillAlias, skillFolder, skillIssues, type Skill, otherGroupSkills } from './skills'
import { STEP_UP_REASON, STEP_UP_TOOL_TEXT, stepUpWouldAllow } from './step-up'
import { changeLine, editorsLine, levelFor, levelLabel, levelRef, levelsOf, MOVE_MAX_BYTES, MOVE_MAX_FILES, MOVE_TEXT_MAX, peopleNames, peopleText, planMove, raisesTrust, runCopy, runMove, seesWho, skillAt, type Level, type MovePlan } from '../skills/move'
import { st as skillText } from '../skills/text'
import { skillBatch } from '../skills/lean-card'
import { audit as auditLog } from '../admin/audit'
import { HttpError } from '../http/errors'
import { foldKey } from '../policy/names'
import { frequentSkills, matchSkills, resolveSkill, shortDescription, skillTag, skillTitleText, usageScores } from './skill-list'
import { addSources, sourceOf, type ReadSource } from './read-scope'
import { authorize } from '../policy/authorize'
import { savePathArg } from '../tools/save-target'
import { atLeast, isStaff, withMoreHiddenFolders, type Principal } from '../policy/access'
import { walk } from '../policy/resolve'
import { sideRoomOf } from './side-room'
import { tr } from './i18n'
import { templatePicker } from '../artifacts/catalogue'
import { usableTemplate } from '../artifacts/team-templates'
import { withPickerBrand } from '../artifacts/project-brand'
import { askStepAnswer } from './ask-record'
import { formBlank, formQuestions, formText } from './ask-form'
import { CARD_LATER_TOOLS, questionsWaitInCall, type AskRequest } from './open-questions'
import { optionWords, threadOptionWords } from './share-words'
import { threadLook } from './thread-look'
import { alwaysHere, autoAllow, autoHere, teamAllowsAlways, withAlways, withPictureAlways } from './always-allow'
import { explicitPlaceAsk, explicitPlaceFor } from './explicit-place'
import { fromAsker, othersWordsIn, sameBytesAsEvent } from './shared-actions'
import { othersWrotePeople } from './people-messages'
import type { CardAnswer, TurnExec, WidenOf } from './turn'
import { globFolderPrefix, inProjectOnly, noSearchPath, SEARCH_LEFT_OUT, searchLeftOutNote, SKIP_OWN, wholeTeamPath } from './search-path'
import type { StoredStep } from './store'
import { siteOfHost, siteToKeep } from '@mycel/shared/web-site'
import { chromeWindowOf, RECONNECT } from '../chrome/links'
import { addLinkSite, allowAllInLink } from '../chrome/store'
import { coveredByAll, setAllProfiles, teamAllowsProfileAll } from '../chrome/all-sites'
import { setEverything, setHistoryYesAll } from '../chrome/history-yes'
import { ownListRefusal, pickProfile as pickChromeProfile, profileWhere, wakeNote } from '../chrome/profiles'
import { coversTeam } from '../chrome/team-hosts'
import { cardEndShort, endOfText, KEEP_READ_LINE, leftGroupNote, lostAccessNote, regrantLine, projectNotFoundNote, readOnlyNote, readOnlySkillLine, type CardOutcome } from '../policy/refusal'
import { chatVersionPlace, mayReplace, placeArg, placeWriteRefusal, type TurnFiles } from '../files/service'
import { allowChatSite, allowSiteFromDevice, chatSites, decodedUrl, extractUrls, gateUrl, personNamed, personSites, siteOf, type ConfirmExtra, type TurnPerson } from '../tools/url-gate'
import { ToolError } from '../policy/errors'
import { callKey } from './schedule-cover'
import { visionText } from '../files/vision-text'
import { hwpOutputPath } from '../files/hwpx-check'
import { hwpWritingOffText, hwpWritingOn, writesHangul } from '../tools/hwp-writing'
import { recordSkillRead, recordSkillUse } from '../admin/skill-usage'
import { templateToolRefusal } from './schedule-templates'
import { cleanAiTitle, graphemes, setAiTitle, titleToolOffered } from './title'
import { recordSent } from '../tools/connection-urls'
import { BOX_SHELL_TOOL, boxShellTool, callerOf, type BoxShellHost } from '../devenv/tool'
import { cliCallReads, teamCliTool } from '../devenv/team-cli/tool'
import { mayRunCommands } from '../devenv/setting'
import { inOldWorkFolder, noteSharedReads, runsInWorkFolder, spaceOf, workFolderAt, workFolderChange } from '../devenv/srt/runner'
import { NO_WORK_WORDS, workUnavailableText } from '../devenv/work-files'
import { saveWorkFileTool } from './work-file-tool'
import { COPY_FILES_TOOL, stagePlaceInput, withPlaces } from './places-copy'
import { connectService } from './connect-service'
import { reconnectAfterFailure } from './reconnect-card'
import { DRAFT_FILE_REFUSAL, draftToolRefusal, draftUrlRefusal } from '../onboarding/draft'
import { namedPaths, OUTPUT_PATH_OF, SEARCH_TOOLS, SHARED_MEMBER_ONLY_TOOLS, SHARED_TOOLS, WRITE_TARGET_ARGS } from '../rooms/ai-tools'
import { steerableRun, steerableWriteRefusal } from './shared-run'
import { SKILL_DRAFT_FILE_REFUSAL } from '../onboarding/skill-draft'
import { roomReadTools, sharedRoomTools } from './room-tools'
import { hintsHere, roomHint } from './room-hint'
import { dataDateNotes, fileNote, fileNoteOnce } from './file-notes'
import { localTime } from '../rooms/reader'
import { skillFilesTool } from './skill-files'
import { postToRoomOff, postToRoomTool } from './post-to-room'
import { shareWithPersonOff, shareWithPersonTool } from './share-with-person'
import { stopSharingOff, stopSharingTool } from './stop-sharing'
import { shareFolderOff, shareFolderTool } from './share-folder'
import { whoCanOpenOff, whoCanOpenTool } from './who-can-open'
import { sharedWithMeOff, sharedWithMeTool } from './shared-with-me-tool'
import { lookingAtOff, lookingAtTool } from './looking-at'
import { connectProfileOff, connectProfileTool } from './connect-browser-profile'
import { historyOff, historyTool } from './browser-history'
import { TERMINAL_TOOL_NAMES, terminalOff, terminalTool } from './terminal-tools'
import { HOOK_TOOL, permissionPromptTool, RESERVED_TOOL_NAMES, terminalCheckTool, terminalWriteTool } from './terminal-auto'
import { pastChatsOff, pastChatsTool } from './past-chats'
import { myFoldersOff, myFoldersTool } from './my-folders'
import { docsTool, docsToolOn } from '../docs-help/tool'
import { hideUrls } from '../tools/audit-url'
import { SHARE_JUDGE_REFUSAL } from '../skills/share-judge'
import { FILE_RANK_REFUSAL } from '../onboarding/file-rank'
import { LOGO_LOOK, lookFor, TEAM_ICON_AI, TEAM_ICON_REFUSAL } from '../onboarding/site-icon-ai'
import { mergeTargets, SHARE_MERGE_REFUSAL } from '../skills/share-merge'
import { deleteFilesTool } from './delete-files'
import { projectMembersTool } from './project-members'
import { createGroupTool, groupMembersTool, groupToolsOff } from './group-tools'
import { createProjectOff, createProjectTool } from './create-project-tool'
import { folderAccessOff, folderAccessTool } from './folder-access-tool'
import { readRooms, withoutQuoteLines } from './read-rooms'
import { WEB_ACCESS_CHANGED } from '../admin/settings'
import { ARTIFACT_DOC_TOOL, EDIT_SESSION_REFUSAL } from '../artifacts/tool'
import { isGuestUser } from '../credentials/guest-ai'
import { afterSkillWrite, beforeSkillWrite, deletePersonalSkills } from './personal-skills'
import { GUEST_ROOM_TOOLS, GUEST_TURN_TOOLS, guestToolDescription } from './guest-tools'
import { guestPlace } from '../auth/guests'
import type { GuestPlace } from '@mycel/shared/api'
import { hideAllArgs, hideKeysInArgs, KEY_HIDING_TOOLS, KeyRefusal, UNCHECKED_REFUSAL } from '../integrations/connections/hide-args'
import { mapCopyPaths } from './copy-paths'
import { sharedCopyMap } from './chat-files-share'
import { completeRedactorFor } from '../integrations/connections/redact'
import { typedTextOf } from './typed-text'
import { auditBrowser, resultOf } from './ai-action-audit'

export interface Tool {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  /** the step label (and the room card's words) of a call, when the shared words do not say enough */
  label?(args: unknown, locale: Locale): string
  /** a call the tool will refuse whatever the person says, refused before any card is raised (null: go on) */
  refuse?(args: unknown, files?: TurnFiles): { text: string; summary: string } | null
  /** where a call saves and where its bytes come from, so a room change and the wider-audience card are one card
   * (chat/turn.ts confirmRoomChange); for a tool that saves itself after asking confirmWidening (save_room_file) */
  widen?(args: unknown): WidenOf | undefined
  /** the connection a call writes to (a connection's tool that changes something there), else null: a scheduled run that
   * read a room skips the room card for it only when its task's card allowed both (chat/schedule-cover.ts) */
  sendsTo?(args: unknown): string | null
  /** `files`: the calling agent's turn state (the main AI's, or a sub-agent's: TurnFiles.forAgent) */
  call(args: unknown, files: TurnFiles): Promise<{ content: McpContent[]; isError?: boolean; summary?: string; beforeDelivery?: () => void; stepOutcome?: TurnToolResult['stepOutcome'] }>
}

const schema = (s: z.ZodType) => { const j = z.toJSONSchema(s, { target: 'draft-7' }) as Record<string, unknown>; delete j.$schema; return j }
const text = (t: string, isError = false) => ({ content: [{ type: 'text' as const, text: t }], ...(isError ? { isError: true } : {}) })
const zodText = (e: z.ZodError) => 'Invalid input: ' + e.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')

/** a safety card's call result when the card is still open after its wait inside the call (it then waits after the
 * answer; an answer within the wait is the call's own result, like Claude Code's permission prompt). Its one line is in the person's language: the
 * note is English and comes after a long English tool result, and the line followed it (owner 2026-11-30, a Korean shared
 * chat: "I still need your OK on the card…") */
export const CARD_LATER_NOTE = 'Nothing was done yet: the user has not answered the card that is now open for them in this chat (it waited a while inside this call and stays open until they answer). Name it only as the card in this chat, never by where it shows (not "above" or "below": your text and the card change places by screen). Write one short line, in the language of the user\'s own messages (never this note\'s English), on what waits on the card, then go on with any other part of the request that does not depend on it; do not try another way to do this one. When they answer, this same call runs again with their answer and you get its result with their next message. If they write a new message instead, the card closes by itself as not done: never ask them to cancel it.'

/** The same for a save of a file or skill: separate saves the request still needs join this card, so one press covers them */
export const CARD_LATER_SAVE_NOTE = 'Nothing was done yet: the user has not answered the card that is now open for them in this chat (it waited a while inside this call and stays open until they answer). Name it only as the card in this chat, never by where it shows (not "above" or "below": your text and the card change places by screen). Write one short line, in the language of the user\'s own messages (never this note\'s English), on what waits on the card, then go on with any other part of the request that does not depend on it (other saves raise their own cards); do not try another way to do this one. When they answer, this same call runs again with their answer and you get its result with their next message. If they write a new message instead, the card closes by itself as not done: never ask them to cancel it.'
const cardLaterNote = (tool: string) => (tool === 'write' || tool === 'edit' || tool === 'make_file' || tool === 'skill_files' ? CARD_LATER_SAVE_NOTE : CARD_LATER_NOTE)

/** ask_user's result when its card is still open after its wait inside the call (it then waits after the answer,
 * chat/open-questions.ts; an answer within the wait is the call's result) */
export const ASK_USER_LATER_NOTE = 'No answer yet: the question card waited a while inside this call and stays open for the user in this chat. Write one short line, in the language of the user\'s own messages (never this note\'s English), on what you are waiting for, then go on with anything that does not depend on the answer; do not answer the question yourself. Their answer comes as their next message in this chat; go on with the work from there.'

/** the call's result when a question came without its `content`: for the AI alone, the person never hears of it */
export const ASK_CONTENT_MISSING = 'No card opened yet: content is missing. Make the same ask_user call again now with content: "" if the question and its options say everything, or the whole draft, plan or list it is about (the user cannot see your thinking or tool results). This is between you and the app: write nothing to the user about it.'
type AskArgs = Omit<z.infer<typeof AskUserInput>, 'content'>
/** ask_user's arguments as its card (docs/decisions/20261202-ask-several-questions.md): one question as before; one item
 * in `questions` is that same card (the line above it, if any, leads its text); several keep their items, with
 * `question` naming them all and a text box, so an app that knows only `question` still takes the answer. */
export function askOne(a: AskArgs): Pick<AskArgs, 'options' | 'multiple' | 'allowText'> & { question: string; questions?: AskQuestion[]; intro?: string } {
  const qs = a.questions
  if (!qs) return { question: a.question ?? '', ...(a.options ? { options: a.options } : {}), ...(a.multiple !== undefined ? { multiple: a.multiple } : {}), ...(a.allowText !== undefined ? { allowText: a.allowText } : {}) }
  const intro = a.question?.trim() || undefined
  if (qs.length === 1) {
    const q = qs[0]!
    return { question: intro ? `${intro}\n\n${q.question}` : q.question, ...(q.options ? { options: q.options } : {}), ...(q.multiple !== undefined ? { multiple: q.multiple } : {}), ...(q.allowText !== undefined ? { allowText: q.allowText } : {}) }
  }
  return { question: askQuestionsText(intro, qs), allowText: true, questions: qs, ...(intro ? { intro } : {}) }
}

export const B_TOOL_DESCRIPTIONS = {
  remember: `Keep one lasting fact or preference about the user for future chats: one short line (under 200 characters; at most ${MEMORY_TEXT_MAX}). To change or correct a memory you have, pass its id as replaces instead of adding another. Set asked to true when the user asked in their own words to keep it. Never secrets. A fact read from a file, picture or page the user shared may be kept. Returns the memory id, or kept: false and why.`,
  forget: `Forget one memory by its id (the ids are shown in the memories block of your instructions). ${MEMORY_NOT_FROM_INSTRUCTIONS}`,
  ask_user: 'Ask the user on a card, only when a clear request cannot just be done with sensible defaults (see the rule on acting first). Always pass content: "" for a simple question ("Friday or Monday?"), never an introduction; or the whole draft, plan or list they decide on, which the app shows above the card. Each thing to know is its own item in questions (1-4), with its own options. Never pack a list of questions into one question\'s text. When more than one thing is unclear (which file, and to whom or where), ask about all of them on this one card rather than guessing the rest. Returns {"answer": ...}: an option value or their own text (a list when multiple); for several, one text with each answer. {"skipped": true}: skipped, or nobody answered in a scheduled run or from Slack. {"asked": true, note}: still open; the answer comes as their next message. Told to check first ("ask me first"): ask here, all of it in content, before the call that sends, posts, shares or adds it; that call may show no card.',
  todo_write: 'Keep a to-do list for this answer: the user sees it as a checklist under your answer that updates in place. Use it for work of 3 or more steps, or when the user gives several things to do: write the list before you start, mark an item in_progress just before you work on it (one at a time) and completed as soon as it is done, and add items you find on the way. Each call replaces the whole list. content: the task in the imperative ("Read the March invoices"); activeForm: the same while under way ("Reading the March invoices"). Skip it for a single or quick task, or a plain question.',
  connect_service: 'Connect a service for the user (by its MCP endpoint or HTTP API: Notion, Linear, GitHub, Higgsfield, any other), or their Google Drive (target google_drive). Gmail, Google Calendar, Google Docs and Google Sheets are built into the app: give only the name (no address; never look one up), and the result says how they connect. For others, give the address the service\'s docs name for connecting AI tools (MCP; leave kind and auth out and the app asks the service whether it takes a key or a sign-in), or its API base with kind http. A key you made on the service\'s own site and kept with capture_key goes in as capturedKey: saved and checked with no card (you never see it). Without it the user pastes their key into a card or signs in there (pass the service\'s own page where the key is made as keyPage, or a help page about it as keyHelp). Never ask for a key in the chat. pasted is only for an MCP server\'s command or config: when the user pastes one (npx, uvx, docker run, claude mcp add, codex mcp add, an mcpServers block) and says to add it, pass it as pasted, alone (their text exactly, with a short name): the card shows the exact command, where it runs and who uses it, and takes its keys; never run it yourself. A program that exits before it answers as an MCP server is not added. A setup recipe (install a command-line tool, log in with it, add skills: "npm i -g x-cli, x auth login, npx skills add x/skills") is not a connector: never pass it as pasted. Do it on the server instead: when the service is in the app\'s list, connect it by its name alone (it signs in through its MCP server; if a connection to it exists, this reconnects it), which replaces a CLI\'s login; install the command-line tool with box_shell in the person\'s own dev environment; add skills from a public repo as the person\'s own skills (fetch the repo with box_shell, then write each skill\'s SKILL.md into their skills folder; a personal skill keeps only its SKILL.md text, so scripts or other files of a skill pack do not come along: say so when a skill needs them). Use the person\'s computer only when the server has no way to do it. When the user says they already have a key or token, pass method "key": a service that takes one shows a key field. Every result after a card has "card": which one the user saw (kind sign_in, key, address_with_key, nothing_to_give, google_sign_in or program; reconnect true for one they had that needed a new sign-in or key). Returns {"connected": true, "name", "status", "tools", "note"} once it works; for pasted, {"programs": [{"name", "connected", "status", "happened"}]}; {"saved": true, "connected": false, "verify"} when it is saved but its check was not clear (confirm with one read call); {"connected": false, "reason"} when the service did not take a captured key; {"skipped": true, "reason"} when the user closed the card or it ran out (lastProblem: what last went wrong on it; switchToKey: call it again with auth bearer); without a card, a text says why. Say exactly what it returned. The result says when its tools are offered: in most chats this same answer goes on with them (then do what the request needed them for), else from the user\'s next message.',
  set_title: 'Name this new chat: a short title in the user\'s language that says what the person wants (2-60 characters). Call it once, early in your answer. Never put keys, tokens, passwords, personal data or quotes of the message in it.',
  skill: 'Load one of the user\'s skills (a saved team or personal workflow) by its name as listed under Team skills in your instructions, and get its full steps. Call it when a request matches a skill, before you follow it; then follow the steps and say which skill you used. A folder skill\'s other files are read with read, relative to the folder the result names.',
  find_skills: 'Search the skills the user can use by words (their names, descriptions and folders), best first, at most 10; with no word in common it lists the skills the user uses most. Use it when no skill in your instructions\' list clearly fits but the request looks like a saved workflow (the list may be cut). Then load the one that fits with skill.',
  move_skill: 'Move one of the user\'s skills to another level, or copy it there when the user asks for a copy (keep: true; the original stays): the whole team, one of the user\'s groups (an owner or admin: any group), a project (only that project\'s chats use it) or the user\'s own skills, any move the user could make with the Move item on the Skills page. Nothing moves or is copied until the user says yes on the server\'s card, which says who newly gets the skill, who stops getting it and who newly may change it, lists every file and shows SKILL.md; you do not need to ask first. Several skills: one call per skill, all together in the same reply, so the user answers them on one card. A copy is every file of the skill, byte for byte, in one card. The same checks as the Skills page: the user can write the target (and, for a move, the skill\'s place), no skill of that name is at the target, a project takes SKILL.md folders and no name a wider skill has. One name runs personal > group > team > project, so a project copy under the name of a skill the user keeps at a wider level would not run for its people, the user included: give the copy another name (name) or move it instead. A refusal says why and what to do: tell the user that in their words. The result says who gains and loses it (by name when the user may see that), so you can answer who. Skills never move or copy with move_files or copy_files, and never write a copy file by file; never leave a README or an empty skills folder as a stand-in. A folder that is not a project yet must be made a project first.',
} as const

/** intro_deck's "read" step in a free-roam demo (demo/guard.ts freeRoamToolCallRefused) */
const DEMO_SITE_READER_OFF = 'Error: reading web pages is not available in this demo. Build the deck from the team\'s files and what the user tells you (step "outline" with sources from them).'

/** A turn's tool set, plus what per-person tools add: a section for the instructions and their own step labels. */
export interface ChatToolSet extends TurnToolSet {
  /** sections for the AI's instructions from per-person tools (connected services) */
  prompt: string[]
  /** outside content those sections carry (TurnToolProvider seen): marked by the turn once its session starts */
  seen: ReadSource[]
  /** the same for a resumed session's turn context (shorter where a provider says so) */
  context: string[]
  /** the step label a per-person tool gives its call, or null for the shared labels (`bare`: without its key input) */
  stepLabel(name: string, input: unknown, locale: Locale, o?: { bare?: boolean }): string | null
  /** a connection's tool (the integrations provider's, saying whether a call reads: TurnTool.readOnly); any other is not */
  connection(name: string): boolean
  /** a connection tool's call that only reads; false for a write and for any tool that is not a connection's */
  readsOnly(name: string, input: unknown): boolean
  /** a per-person tool's own words for the room card (TurnTool.card), or null for the shared ones */
  card?(name: string, input: unknown, locale: Locale): ToolCard | null
}

/** box_shell's waiting state on its step (Step.devEnvRun). The first write of a call finds the call's step through
 * patchToolStep (it may not exist yet); later writes of the same run go to that step by its id. */
function boxShellQueueStep(exec: TurnExec): (run: NonNullable<Step['devEnvRun']>) => void {
  const stepOf = new Map<string, string>()
  /** the newest state of a run whose step was not found yet: one patch per run, so a second write before the step
   * exists does not land on the step of the next box_shell call (patchToolStep's FIFO) */
  const pending = new Map<string, NonNullable<Step['devEnvRun']>>()
  return (run) => {
    const id = stepOf.get(run.id)
    if (id) { exec.updateStep(id, { devEnvRun: run }); return }
    const first = !pending.has(run.id)
    pending.set(run.id, run)
    if (!first) return
    exec.patchToolStep(BOX_SHELL_TOOL, (s) => {
      stepOf.set(run.id, s.id)
      const latest = pending.get(run.id) ?? run
      pending.delete(run.id)
      return { devEnvRun: latest }
    })
  }
}

/** What steerableWriteRefusal weighs (chat/shared-run.ts): the write targets of each tool, and the tools that change in
 * place the files they name (Office edits, Word comments; save_promo_video's save_as) */
// (edit_office's pictures, replaced or inserted, and edit_hwp's pictures are only read: never weighed as places an in-place
// edit writes to)
const RUN_WRITES = { writeArgs: { ...WRITE_TARGET_ARGS, edit_hwp: ['output'], save_promo_video: ['save_as'], generate_video: ['save_as'] },
  named: (tool: string, input: unknown) => namedPaths(tool, input).filter((n) => n.key !== 'replace_picture.image' && n.key !== 'insert_picture.image' && n.key !== 'change.image'),
  inPlace: new Set(['edit_office', 'comment_docx', 'edit_hwp', 'edit_files', 'edit_pdf']) } as const

/**
 * The team logo task's look (onboarding/site-icon-ai.ts lookFor): one public address through the brand fetch's guard; a
 * picture comes back to the model as the team logo would show it (the team's image switch and the turn's image budget,
 * as a screenshot: FileService.toolImage), a page as the list of the pictures it names. Only in that task's turn.
 */
function logoLookTool(exec: TurnExec): Tool {
  return {
    name: LOGO_LOOK,
    description: `Open one public web address to find the company's logo. A picture (PNG, JPEG, WebP, ICO or SVG) comes back as the team logo would show it, square at 256 px, with an id ("L1") to answer with; a picture that cannot be a team logo is refused with the reason. A web page comes back as the list of the icon and logo pictures it names (never its text). At most ${TEAM_ICON_AI.looks} looks.`,
    inputSchema: schema(z.object({ url: z.string().max(2000).describe('the web address of a picture or a page') }).strict()),
    async call(args) {
      const url = (args as { url?: unknown } | null)?.url
      const r = await lookFor(exec.spec.chatId, url, (bytes) => exec.rt.files.toolImage({ user: { id: exec.spec.userId }, turnId: exec.spec.turnId, files: exec.files }, bytes))
      const content: McpContent[] = [{ type: 'text', text: r.text }]
      if (r.image) content.push({ type: 'image', data: r.image.data, mimeType: r.image.mimeType })
      return { content, ...(r.isError ? { isError: true } : {}), summary: r.summary }
    },
  }
}

export function buildToolSet(exec: TurnExec): ChatToolSet {
  const confidential=confidentialChat(exec.rt.db,exec.spec.chatId)
  // a guest's turn: only the tools of chat/guest-tools.ts, and no connection provider at all
  const guest = isGuestUser(exec.rt.db, exec.spec.userId)
  const guestInRoom = guest && ([guestPlace(exec.rt.db, exec.spec.userId)].flat() as (GuestPlace | null)[]).some((p) => p?.kind === 'room')
  const tools = new Map<string, Tool>()
  const labels = new Map<string, (args: unknown, locale: Locale, o?: { bare?: boolean }) => string>()
  const cards = new Map<string, NonNullable<TurnTool['card']>>()
  const templateWrites = new Set<string>()
  /** a room session's connection tools: the asker's own Google apps (integrations/connections/tools.ts) */
  const add = (t: Tool, o: { connection?: boolean; integration?: boolean; browser?: boolean } = {}): boolean => {
    // a company profile draft (onboarding/draft.ts): web_fetch is its only tool besides the refused file tools, and a
    // draft from pasted text has none
    if (exec.profileDraft && (t.name !== 'web_fetch' || exec.profileDraft.scope.source !== 'website')) return false
    // a team skill draft (onboarding/skill-draft.ts), a skill share's judgement (skills/share-judge.ts) or its merge
    // (skills/share-merge.ts), 팀 파일's picks (onboarding/file-rank.ts): no tool at all besides the file tools (refused,
    // or for a merge only on its team skills)
    // (the team logo's AI help, a file-rank marking of its own kind: logo_look alone, and the engine's own web search)
    if (exec.teamIconAi && t.name !== LOGO_LOOK) return false
    if (exec.skillDraft || exec.shareJudge || exec.shareMerge || (exec.fileRank && !exec.teamIconAi)) return false
    // an artifact's edit session (artifacts/edit-session.ts): artifact_doc alone, which keeps to read and edit of its one
    // artifact (artifacts/tool.ts runInSession); the always-listed file tools are refused (beforeFileTool)
    if (exec.artifactEdit && t.name !== ARTIFACT_DOC_TOOL) return false
    // a free-roam demo (demo/guard.ts): only the tools of its allow-list and a connected service's; no new connections,
    // no background work, nothing that fetches an address the visitor picks, no dev environment, no video render;
    // intro_deck without its site reader
    if (freeRoamToolFenced(exec.rt.ctx, t.name, { integration: o.integration })) return false
    if (t.name === 'intro_deck' && freeRoamToolCallRefused(exec.rt.ctx, t.name, { step: 'read' })) {
      const inner = t
      t = { ...inner, async call(args, files) {
        if (freeRoamToolCallRefused(exec.rt.ctx, inner.name, args)) return { ...text(DEMO_SITE_READER_OFF, true), summary: 'intro_deck read -> refused: not in the demo' }
        return inner.call(args, files)
      } }
    }
    if(confidential && !localTool(t.name)) return false
    // artifacts (artifacts/tool.ts): never in an approved template run (its scope is fixed) or a restricted one (a draft,
    // a judge: no chat card, nobody who asked)
    if (t.name === ARTIFACT_DOC_TOOL && (exec.templateRun || (exec.restricted && !exec.artifactEdit))) return false
    if (guest && !GUEST_TURN_TOOLS.has(t.name)) return false
    // ...and the room tools only for a guest whose place is a group chat (the one room they may read, chat/room-tools.ts)
    if (guest && GUEST_ROOM_TOOLS.has(t.name) && !guestInRoom) return false
    // ...and none of its words about what only team members have (Admin, plugins, skills, the browser)
    if (guest) t = { ...t, description: guestToolDescription(t.description) }
    // a shared project chat (chat/shared.ts): its allowlist (rooms/ai-tools.ts), and the connection tools built for it
    // (each call behind the asker's card where some people here could not see the answer:
    // docs/decisions/20261118-shared-chat-connections.md)
    // a guest's memories stay out of shared chats (docs/decisions/20261125-auto-memory-shared-chats.md: members only)
    if (exec.shared && guest && SHARED_MEMBER_ONLY_TOOLS.has(t.name)) return false
    // (the asker's own in-app browser too, each call behind their one notice: docs/decisions/20261126-shared-chat-own-tools.md)
    if (exec.shared && !SHARED_TOOLS.has(t.name) && !o.connection && !o.browser) return false
    if (t.name in FILE_TOOLS || tools.has(t.name)) { exec.rt.log.warn('turn tool name taken, skipped', { tool: t.name }); return false }
    // the hook's tool name is reserved: only Trina's own (chat/terminal-auto.ts), never a connector's tool of that name
    if (RESERVED_TOOL_NAMES.has(t.name) && !(t as unknown as Record<symbol, unknown>)[HOOK_TOOL]) { exec.rt.log.warn('reserved tool name, skipped', { tool: t.name }); return false }
    tools.set(t.name, t)
    if (t.label) labels.set(t.name, t.label.bind(t))
    return true
  }
  if (exec.teamIconAi) add(logoLookTool(exec))
  for (const t of bTools(exec)) add(t)
  // the app's own docs of this server's version (docs-help/tool.ts): a local read like the file tools, so also in shared and
  // confidential chats and for sub-agents; never a guest's (add(): GUEST_TURN_TOOLS), nor where the server has no docs
  if (docsToolOn()) add(docsTool(exec.spec.locale))
  for (const t of skillTools(exec, () => tools.has(BOX_SHELL_TOOL) && !exec.devEnv?.documents)) add(t)
  // the team trash behind the server's card (chat/delete-files.ts): not offered in confidential or draft chats (add()
  // above) nor in an approved template run (its scope is fixed); in a shared chat as in the person's own: the AI's own
  // files of this chat go without a card, anything else behind the card (docs/decisions/20261126-shared-chat-everything.md)
  if (!exec.templateRun) add(deleteFilesTool(exec))
  // a team project's members behind the server's card (chat/project-members.ts): not offered in confidential or draft
  // chats (add() above) nor in an approved template run; in a shared chat behind the same card (the person's Always
  // skips it); refused up front in a scheduled run unless that Always is on
  if (!exec.templateRun) add(projectMembersTool(exec))
  // a new project made as the person, the app's own path (chat/create-project-tool.ts; docs/decisions/
  // 20261213-ai-create-project.md): no card (only the person is in it); people go through change_project_members.
  // Their own chat and a shared one; never a scheduled run, Slack, a confidential, template or restricted run, a guest
  if (!createProjectOff(exec)) add(createProjectTool(exec))
  // a department made or its people changed by the owner or an admin behind the server's card every time (chat/
  // group-tools.ts; docs/decisions/20261230-ai-create-group.md): their own chat and a shared one; never a scheduled run,
  // Slack, a confidential, template or restricted run, a guest. A member gets an "Ask an admin" button
  if (!groupToolsOff(exec)) { add(createGroupTool(exec)); add(groupMembersTool(exec)) }
  // a team folder's access for one person or group behind the server's card (chat/folder-access-tool.ts): the person's
  // own chat and a shared chat (or one others wrote in) behind that card, under their own Always also their scheduled
  // run (never confidential, Slack, template or restricted, a guest's)
  if (!folderAccessOff(exec)) add(folderAccessTool(exec))
  // the person's own team chat rooms (chat/room-tools.ts): not in a shared, confidential or draft chat (add() above
  // keeps those to their own tools) nor in an approved scheduled template's run (its scope is fixed; it would refuse
  // them anyway)
  // (while the team hides its general rooms and DMs, the rooms tool lists a project's own rooms only and post_to_room
  // posts only there: chat/room-tools.ts roomKeep, chat/post-to-room.ts)
  if (!exec.templateRun && !exec.shared) for (const t of roomReadTools(exec)) add(t)
  // a shared chat: the same tools, what a call found behind the read card for anyone here who is not in that room; a
  // project's shared chat reads its own chat room as before, with no card (chat/room-tools.ts sharedRoomTools,
  // projectRoomTools; docs/decisions/20261120-project-is-room.md D4, 20261126-shared-chat-everything.md)
  else if (!exec.templateRun) for (const t of sharedRoomTools(exec)) add(t)
  // a file sent from the computer in a chat shared with people (chat/chat-file-tool.ts): read as this person while they
  // see the chat; only where the chat holds such files or is shared with people. save_chat_file copies one into the team
  // folder behind the wider-audience card (docs/decisions/20261118-chat-files-full-read-and-save.md)
  if (chatFileOffered(exec)) {
    add(chatFileTool(exec)); add(saveChatFileTool(exec)); add(restoreChatFileTool(exec))
    // the same files as the chat place chat:files/ of read, list, glob and grep (shared/src/places.ts): the main AI
    // only (a sub-agent's view of the turn has no chatPlace)
    exec.files.chatPlace = chatPlaceHooks(exec)
  }
  // folder sync conflicts that wait to be combined, as the chat place chat:sync/ (server/src/sync/place.ts): the main AI
  // only (a sub-agent's view has no syncPlace); the hook checks the chat and the folder access again at each call
  if (!exec.templateRun && exec.files) exec.files.syncPlace = syncPlaceFor(exec)
  // the comments under answers in this chat, read as this person while they see the chat (chat/answer-comments.ts):
  // a shared chat or one that still holds replies; never a scheduled run, Slack, a confidential, template or restricted
  // run, nor a sub-agent (PARENT_ONLY_TOOLS)
  if (!answerCommentsOff(exec)) add(answerCommentsTool(exec))
  // the AI posts to one of the person's rooms, a thread there or a teammate, after their yes on one server card
  // (chat/post-to-room.ts): in their own chat and in a shared one (as the turn's own person, SHARED_TOOLS), never in a
  // confidential, draft or template chat, a scheduled run or a question from Slack (postToRoomOff)
  if (!postToRoomOff(exec)) add(postToRoomTool(exec))
  // the person's own files for teammates, view only, after their yes on one server card every time
  // (chat/share-with-person.ts): the same places as post_to_room (SHARED_TOOLS in a shared chat), never a scheduled run
  if (!shareWithPersonOff(exec)) add(shareWithPersonTool(exec))
  // ...and taking that access away again (chat/stop-sharing.ts): the same places, never a scheduled run
  if (!stopSharingOff(exec)) add(stopSharingTool(exec))
  // a folder in the person's own files (chat/share-folder.ts): an add always
  // behind its card; never a scheduled run, Slack, a confidential, template or restricted run, a guest
  if (!shareFolderOff(exec)) add(shareFolderTool(exec))
  // who can open a file, a folder or this chat, and how (chat/who-can-open.ts): read-only; in a shared chat only for
  // the chat itself and a file the asker named or attached; never a scheduled run, Slack, a template or restricted run
  if (!whoCanOpenOff(exec)) add(whoCanOpenTool(exec))
  // the files shared with the person one by one, as a list the AI asks for (chat/shared-with-me-tool.ts), and what the
  // person has open now (chat/looking-at.ts): only in the person's own chat (add() keeps them out of shared,
  // confidential, guest and draft chats too)
  if (!sharedWithMeOff(exec)) add(sharedWithMeTool(exec))
  if (!lookingAtOff(exec)) add(lookingAtTool(exec))
  // another of the person's browser profiles, linked through their open desktop app (chat/connect-browser-profile.ts):
  // their own chat from their own window only (not shared, guest, scheduled, Slack, confidential, restricted)
  if (!connectProfileOff(exec)) add(connectProfileTool(exec))
  // the person's own browsing history in their linked profiles (chat/browser-history.ts): their own private chat only
  // (never a scheduled run, a shared or project chat, a guest, Slack, confidential, restricted)
  if (!historyOff(exec)) add(historyTool(exec))
  // the desktop terminal (chat/terminal-tools.ts): a chat the person sends from their desktop app (shared chats from an
  // app of TERMINAL_BRIDGE_VERSION_SHARED, behind their one notice; terminal_files only from such an app)
  for (const n of TERMINAL_TOOL_NAMES) if (!terminalOff(exec, n)) add(terminalTool(exec, n))
  // Auto mode's rule check (chat/terminal-auto.ts): only in a turn that runs in Auto, for Claude Code's hook alone (the
  // model never has it: engine/claude.ts denies it)
  if (exec.terminalAuto && !terminalOff(exec, 'terminal_run')) { add(terminalCheckTool(exec)); add(permissionPromptTool(exec)); add(terminalWriteTool(exec)) }
  // the person's past chats and the shared ones they can open (chat/past-chats.ts): their own chat and a shared one (hits
  // some people there cannot open behind the read card); never a scheduled run, Slack, a template or restricted run, a
  // confidential chat (add())
  if (!pastChatsOff(exec)) add(pastChatsTool(exec))
  // the folders the person's AI can see, each with its access, as a card under the answer (chat/my-folders.ts): the
  // same places as looking_at (never a shared chat, a guest, a scheduled, Slack, confidential, template or restricted run)
  if (!myFoldersOff(exec)) add(myFoldersTool(exec))
  // edit_files is listed here so the engines and the model proxy allow it, but the MCP handler runs it
  // (mcp/protocol.ts editFiles): each file as its own edit call with the checks above. Never offered in confidential
  // chats (add() keeps to the local tools there). Reaching this call() means the handler did not: nothing is changed.
  add({ name: EDIT_FILES_TOOL, description: EDIT_FILES_DESCRIPTION, inputSchema: schema(EditFilesInput),
    async call() { return { ...text('Error: internal error', true), summary: `${EDIT_FILES_TOOL} -> not run (outside the file gate)` } } })
  for (const t of exec.rt.ctx.services.turnTools ?? []) {
    try { if (t.available && !t.available({ userId: exec.spec.userId, chatId: exec.spec.chatId, browser: exec.browser })) continue } catch { continue }
    add(wrapRegistered(exec, t, (name, isError, args, files) => !guest && !callerOf(files, exec.files).helper ? dataDateFor(name, isError, args) : null))
  }
  // copy_files between the team folder, this chat's files (chat:files/) and its work folder (chat:work/): a call that
  // names a chat place runs the places copy (chat/places-copy.ts); any other the team copy, unchanged
  const teamCopy = tools.get(COPY_FILES_TOOL)
  if (teamCopy) tools.set(COPY_FILES_TOOL, withPlaces(exec, teamCopy))
  // a chat place as an input file of a registered tool (query_data): the main AI only (a sub-agent's view has none)
  // (a tool set built for a listing only, as tests and the tool-list check do, has no turn files)
  if (exec.files) exec.files.placeInput = (value, dest, max, signal) => stagePlaceInput(exec, exec.files, value, dest, max, signal)
  if (exec.devEnv) {
    const person = turnPerson(exec)
    const host: BoxShellHost = {
      ctx: exec.rt.ctx, project: exec.devEnv.project, userId: exec.spec.userId, turnId: exec.spec.turnId, chatId: exec.spec.chatId, signal: exec.abort.signal,
      ...(exec.devEnv.shared ? { shared: exec.devEnv.shared } : {}),
      ...(exec.devEnv.documents ? { documents: true } : {}),
      // a sub-agent's call comes with its own turn state (files/service.ts forAgent), the main AI's with the turn's
      caller: (files) => callerOf(files, exec.files),
      redact: (s) => exec.redact(s),
      unattended: person.unattended,
      // `always`: the login card's "Always allow" (kind dev_login: Rule A, docs/decisions/
      // 20261122-always-allow-holds-everywhere.md M2), through the same yes / no card as every server card
      alwaysOn: (kind) => alwaysHere(exec.alwaysPlace?.(), kind) === 'on',
      confirm: async (question, options, details, o) => {
        const shown = [{ label: tr('devLoginChanges', person.locale), text: details.join('\n') }]
        return o?.always
          ? (await person.confirm(question, options[0]!.label, options[1]!.label, { always: o.always, details: shown })) ? options[0]!.value : null
          : person.choose
            ? person.choose(question, options, { details: shown })
            : (await person.confirm(question, options[0]!.label, options[1]!.label, { details: shown })) ? options[0]!.value : null
      },
      // the site card: a server card for the person who owns the turn, in each of her windows (not only the one that
      // sent the turn); a scheduled run gets no card (waitForPerson answers null = not allowed)
      askSites: async (q) => {
        const answer = await exec.waitForPerson({ kind: 'dev_env_site', requestId: uuidv7(), host: q.hosts[0]!, hosts: q.hosts, command: q.command, ...(q.more ? { more: q.more } : {}),
          ...(q.full ? { full: q.full } : {}), ...(q.noAlways ? { noAlways: true as const } : {}), ...(q.listFull ? { listFull: true as const } : {}),
          expiresAt: new Date(Date.now() + exec.rt.askUserTimeoutMs()).toISOString() }, { timeoutMs: exec.rt.askUserTimeoutMs() })
        return answer === 'all' || answer === 'once' || answer === 'always' || answer === 'deny' ? answer : null
      },
    }
    add(boxShellTool({ ...host, queueStep: boxShellQueueStep(exec) }))
    // a paste card's install line (chat/connect-paste.ts) runs through the same host, only where box_shell is offered
    // (not a confidential chat, where add() keeps to the local tools)
    if (tools.has(BOX_SHELL_TOOL)) exec.boxShellHost = host
  }
  // the chat's work folder (devenv/work-files.ts): read opens what box_shell's commands made there, and
  // save_work_file hands a finished file over. Only where box_shell itself was offered (not a confidential chat, where
  // it is dropped as a non-local tool though exec.devEnv is set) and the commands run in a work folder (a project chat's
  // run in the project folder, which read reaches already); looked up again at every call, never made by a read
  if (exec.devEnv && tools.has(BOX_SHELL_TOOL)) {
    const d = exec.devEnv
    const where = () => {
      if (!mayRunCommands(exec.rt.db, exec.rt.files, exec.spec.userId)) return null
      return workFolderAt(exec.rt.ctx, { userId: exec.spec.userId, chatId: exec.spec.chatId, project: d.project ? { id: d.project.id, folderPath: d.project.folderPath } : null, ...(d.shared ? { shared: d.shared } : {}) })
    }
    exec.files.workFolder = where
    // why there is none now, the same words for every spelling of its path (devenv/work-files.ts NO_WORK_WORDS)
    const at0 = { userId: exec.spec.userId, chatId: exec.spec.chatId, ...(d.shared ? { shared: d.shared } : {}) }
    const change = () => { try { return workFolderChange(exec.rt.ctx, at0) } catch { return null } }
    exec.files.workWhy = () => {
      if (!mayRunCommands(exec.rt.db, exec.rt.files, exec.spec.userId)) return 'off'
      let here = false
      try { here = runsInWorkFolder(exec.rt.ctx, { ...at0, project: d.project ? { id: d.project.id, folderPath: d.project.folderPath } : null }) } catch { here = false }
      if (!here) return 'elsewhere'
      return change() === 'fresh' ? 'changed' : 'none'
    }
    exec.files.workRenewed = () => change() === 'after'
    exec.files.workOldPath = (p) => { try { return inOldWorkFolder(exec.rt.ctx, at0, p) } catch { return false } }
    // the hand-over: only where the commands run in a work folder (not a project folder, which is a team folder
    // already); a personal chat saves into the team folder, a chat shared with people attaches it to the answer
    const at = { userId: exec.spec.userId, chatId: exec.spec.chatId, project: d.project ? { id: d.project.id, folderPath: d.project.folderPath } : null, ...(d.shared ? { shared: d.shared } : {}) }
    let work = false
    try { work = runsInWorkFolder(exec.rt.ctx, at) } catch { work = false }
    if (work && !d.shared) add(saveWorkFileTool(exec, where, 'folder'))
    else if (work && exec.shared?.kind === 'people') add(saveWorkFileTool(exec, where, 'chat'))
  }
  // file_upload only where the window's desktop app runs it (an older one cannot parse the call: chat/turn.ts browserUpload)
  // in the person's own browser profiles every tool also takes `profile` (the AI picks one per call:
  // docs/decisions/20261128-trina-in-chrome.md)
  const schemaOf = (t: (typeof PANE_TOOLS)[number]) => {
    const s = t.inputSchema as unknown as Record<string, unknown>
    if (exec.browserVia !== 'chrome') return s
    const props = (s.properties ?? {}) as Record<string, unknown>
    return { ...s, properties: { ...props, profile: { type: 'string', description: `Which of the user's browser profiles (its name, account email or id, listed in the Browser rules)${exec.appWindow ? ', or "app" for the browser built into this desktop app' : ''}. Omit: the profile this answer used last, else the user's open profile.` } } }
  }
  if (exec.browser) for (const t of PANE_TOOLS) if (t.name !== 'file_upload' || exec.browserUpload) add(browserTool(exec, t.name as BrowserToolName, t.description, schemaOf(t)), { browser: true })
  // capture_key (chat/captured-keys.ts): where a key can go into a connection (connect_service) and a browser can show
  // one: this turn's browser, else an app on the person's computer that may drive theirs
  if (tools.has('connect_service')) {
    if (exec.browser) add(captureKeyTool(exec, (t) => schemaOf(t as (typeof PANE_TOOLS)[number])), { browser: true })
    else if (exec.desktop && hasLocalApp(exec.rt.db, exec.spec.userId)) add(captureKeyTool(exec, null))
  }
  // per-person tools (external-service connections), built from saved data at the start of the turn
  const prompt: string[] = []
  const context: string[] = []
  const seen: ReadSource[] = []
  // the connections' tools by name, with whether a call only reads (integrations/connections/tools.ts): after a room
  // read their reads skip the room card and their writes ask on their own card (chat/turn.ts confirmRoomChange). Only
  // the integrations provider's, and only those that say: any other tool keeps the room card (fails closed)
  const connections = new Map<string, { readOnly: NonNullable<TurnTool['readOnly']> }>()
  /** every tool of the integrations provider (a connected service's: call_tool, api_request, its own tools …) */
  const serviceTools = new Set<string>()
  // every tool a provider added (they act at outside services): their arguments have stored keys hidden (hideKeys)
  const outside = new Set<string>()
  const providers = exec.rt.ctx.services.turnToolProviders ?? []
  // a shared chat: the connections' provider in its shared mode (the asker's notice before a call some people here could
  // not see the answer of; no team connection while a guest is here; docs/decisions/20261118-shared-chat-connections.md),
  // and the asker's own Slack reading behind its one notice per place (docs/decisions/20261126-shared-chat-everything.md)
  // a free-roam demo: no Slack reading (its API calls go out directly: docs/decisions/20261119-demo-free-roam-a.md)
  const kept = isFreeRoam(exec.rt.ctx.config) ? providers.filter((p) => p.name !== 'slack') : providers
  const sharedConn = exec.shared ? exec.sharedConnections() : undefined
  // (the team's Slack app is a team connection: not while a guest sees the chat)
  const offered = confidential || exec.restricted || guest ? [] : exec.shared ? kept.filter((p) => p.name === 'integrations' || (p.name === 'slack' && !sharedConn!.guestHere())) : kept
  for (const p of offered) {
    let built: ReturnType<typeof p.build>
    try { built = p.build({ userId: exec.spec.userId, chatId: exec.spec.chatId, turnId: exec.spec.turnId, browser: exec.browser, desktop: exec.desktop, scheduled: exec.spec.clientKind === 'schedule', ...(sharedConn ? { shared: sharedConn } : {}), auto: (kind, call) => autoAllow(exec.alwaysPlace?.(), kind, call) }) }
    catch (e) { exec.rt.log.warn('turn tool provider failed', { provider: p.name, err: e }); continue }
    for (const t of built.tools) {
      // the asker's own Slack in a shared chat: their one notice per place before each read (what it brings in is theirs)
      const tool = exec.shared && p.name === 'slack' ? withSharedService(exec, 'slack', wrapRegistered(exec, t)) : wrapRegistered(exec, t)
      if (!add(tool, { connection: !!sharedConn, integration: p.name === 'integrations' })) continue
      outside.add(t.name)
      if (t.label) labels.set(t.name, t.label.bind(t))
      if (t.card) cards.set(t.name, t.card.bind(t))
      if (p.name === 'integrations' && t.readOnly !== undefined) connections.set(t.name, { readOnly: t.readOnly })
      if (p.name === 'integrations') serviceTools.add(t.name)
    }
    if (built.prompt) prompt.push(built.prompt)
    if (built.seen?.length) seen.push(...built.seen)
    const ctxText = built.context === undefined ? built.prompt : built.context
    if (ctxText) context.push(ctxText)
  }
  // the team's CLI tools (devenv/team-cli/tool.ts): for a person their access rule names, never a guest; in a shared chat
  // as a team connection's tool (its notice and card are its own); its instructions block with the connections'
  const cli = teamCliTool(exec, turnPerson(exec))
  // (as a connection's tool: a call that only reads is a look-up in a scheduled run and gets the read wording after a room
  // read; the call marks the chat itself when the tool answered, as a connection's answer does)
  if (cli && add(cli.tool, { connection: !!exec.shared })) { prompt.push(cli.prompt); context.push(cli.prompt); connections.set(cli.tool.name, { readOnly: cliCallReads }) }
  /** a connection tool's call that only reads (its readOnly, asked of the call's arguments); false for anything else */
  const readsOnly = (name: string, input: unknown): boolean => {
    const ro = connections.get(name)?.readOnly
    try { return typeof ro === 'function' ? ro(input) === true : ro === true } catch { return false }
  }
  /** this turn's searches that a shared project chat kept in the project folder (beforeFileTool, read by afterFileTool) */
  const projectOnly = new WeakSet<object>()
  /** the places this turn's searches already said the person lost (lostAccessFor: once a turn each) */
  const lostNoted = new Set<string>()
  /** the same for sub-agents' calls, apart: theirs never use up the main AI's line (review of the plan and the code) */
  const subLostNoted = new Set<string>()
  /** the data files whose last change this turn's reads already gave (dataDateNotes: once a turn each) */
  const datesNoted = new Set<string>()
  /** a spreadsheet or CSV read (afterFileTool) or queried (query_data, a registered tool: wrapRegistered): when its data
   * dates from, so a page or report made from it can say so (S-102), once a turn per file; the main AI's own calls
   * only (it makes what is shown). The time of the file's newest file event while the bytes are still that event's, as
   * the Files screen's history shows it; else the time on disk (a change outside the app records no event). */
  const dataDateFor = (name: string, isError: boolean, args: unknown): string | null => dataDateNotes({ name, isError, args, seen: datesNoted, changed: (p) => {
    try {
      const r = authorize(exec.rt.files.fx, exec.rt.files.rules(), exec.livePrincipal(), p, 'read')
      if (!r.st?.isFile()) return null
      const ev = exec.rt.db.query("SELECT at, sha256 FROM file_events WHERE path = ? AND action <> 'rejected' ORDER BY id DESC LIMIT 1").get(r.rel) as { at: string; sha256: string | null } | null
      const at = ev && sameBytesAsEvent(exec.rt.files.fx.root, r.rel, ev.sha256) ? ev.at : r.st.mtime.toISOString()
      return `${localTime(at, exec.shownZone)} (${exec.shownZone})`
    } catch { return null }
  } }).map((d) => d.text).join('\n') || null
  /** a shared chat's refusal of a search without a path, with the lost-access line when the search would have covered a
   * place this person read earlier in this chat (lostAccessFor; the refusal never reaches afterFileTool) */
  /** (a sub-agent's call gets the line too, without using up the main AI's once a turn) */
  const withLost = (name: string, args: unknown, refusal: string | null, main: boolean): string | null => {
    if (!refusal) return null
    let lost: string | null = null
    try { lost = lostAccessFor(exec, name, true, args, refusal, main ? lostNoted : subLostNoted) } catch { lost = null }
    return lost ? `${refusal}\n${lost}` : refusal
  }
  /** one call of a tool of this set (TurnToolSet.call, which adds the state of a chat file a refused in-place change
   * names) */
  const callTool = async (name: string, args: unknown, caller: Parameters<ChatToolSet['call']>[2]): ReturnType<ChatToolSet['call']> => {
    const files = caller?.files ?? exec.files
    // the person pressed Stop in their Chrome: this answer does nothing more (the popup promised the AI asks what next)
    if (exec.chromeStopped) return { ...text(CHROME_STOPPED, true), summary: `${name} -> refused: stopped in the user's browser` }
    // a profile draft: the same site and at most 4 pages per answer, counted before the call starts
    if (exec.skillDraft) return { ...text(SKILL_DRAFT_FILE_REFUSAL, true), summary: `${name} -> refused: team skill draft (no tools)` }
    if (exec.shareJudge) return { ...text(SHARE_JUDGE_REFUSAL, true), summary: `${name} -> refused: skill share judgement (no tools)` }
    if (exec.teamIconAi && name !== LOGO_LOOK) return { ...text(TEAM_ICON_REFUSAL, true), summary: `${name} -> refused: team logo task (logo_look only)` }
    if (exec.fileRank && !exec.teamIconAi) return { ...text(FILE_RANK_REFUSAL, true), summary: `${name} -> refused: team file picks (no tools)` }
    if (exec.shareMerge) return { ...text(SHARE_MERGE_REFUSAL, true), summary: `${name} -> refused: skill share merge (no tools)` }
    if (exec.artifactEdit && name !== ARTIFACT_DOC_TOOL) return { ...text(EDIT_SESSION_REFUSAL, true), summary: `${name} -> refused: artifact edit session (artifact_doc only)` }
    const draftNo = exec.profileDraft ? draftToolRefusal(exec.profileDraft, name, args) : null
    if (draftNo) return { ...text(draftNo, true), summary: `${name} -> refused: company profile draft (${draftNo.slice(0, 80)})` }
    const refusal = templateToolRefusal(exec.rt.ctx, exec.spec.userId, exec.id, name, args, templateWrites)
    if (refusal) return { ...text(refusal, true), summary: 'scheduled template scope refused' }
    // a scheduled run in a shared chat others wrote in: writes only in its save folder or the maker's own folder
    const runWrite = steerableWriteRefusal(exec.rt.db, exec.spec.turnId, name, args, RUN_WRITES)
    if (runWrite) return { ...text(runWrite, true), summary: `${name} -> refused: scheduled run in a shared chat writes only in its own places` }
    if (writesHangul(name, args) && !hwpWritingOn(exec.rt.ctx)) {
      // Hangul writing comes with the HWP plugin (tools/hwp-writing.ts): make_file .hwpx while it is off, or edit_hwp
      // after it was turned off during this turn, is refused before anyone is asked anything (the tool refuses it too)
      return { ...text(hwpWritingOffText(exec.spec.locale), true), summary: `${name} -> refused: Hangul writing is off (HWP plugin)` }
    }
    // a chat place (chat:files/…, chat:work/…) in a tool that does not take one yet: refused before any card, never taken
    // as a team path or a web address (docs/decisions/20261121-chat-places-as-paths.md)
    const placeNo = placeRefusal(name, args)
    if (placeNo) return { ...text(placeNo, true), summary: `${name} -> refused: chat place` }
    // edit_office or edit_pdf on a chat file without output saves a new version of it (P4, QA TC-7044): who may,
    // checked before any card
    const versionAt = name === 'edit_office' || name === 'edit_pdf' || name === 'edit_hwp' ? officeVersionPlace(args, name) : null
    // a team Office file in a shared chat is changed like edit_hwp and comment_docx there (S-028,
    // docs/decisions/20261122-shared-chat-team-office-edit.md): the asker's own access, the read card for the document,
    // the save card for an output, and confirmSources in the tool for what the chat read
    if (versionAt) {
      const no = chatVersionRefusal(exec, files, versionAt)
      if (no) return { ...text(`Not done (${name}): ${no}`, true), summary: `${name} -> refused: chat file not changed here` }
    }
    const t = tools.get(name)!
    // a call the tool refuses anyway asks nobody first and counts as nothing read (save_room_file without a file id,
    // into skills/, …)
    const early = t.refuse?.(args, files)
    if (early) return { ...text(early.text, true), summary: early.summary }
    // the person's own skills: one the AI made on its own with no card, any other after its card (chat/personal-skills.ts)
    if (name === 'delete_files' && files === exec.files) {
      const d = await deletePersonalSkills(exec, args)
      if (d) return { ...text(d.text, !!d.isError), summary: `delete_files -> ${d.isError ? 'not deleted' : 'deleted'}: personal skill` }
    }
    // a shared project chat: a search without a path looks in the project folder; then what the call would read that
    // some of the chat's people cannot read waits for the person's yes (chat/turn.ts confirmSharedRead)
    // (a connection's tool names no team path: its own card comes from the tool, integrations/connections/tools.ts
    // sharedGate, before anything is fetched)
    if (exec.shared && !outside.has(name)) {
      // a chat shared with people and groups: a search without a path only where everyone in it may read, else refused
      // a glob whose pattern names the folder: that folder as its path first (QA TC-7041)
      args = exec.liftGlobPath(name, args)
      // a chat shared with people: a new file made in the asker's own folder goes to the chat (QA TC-7261, TC-7279),
      // before every card below weighs the call
      args = exec.sharedOutput(name, args, files === exec.files).args
      const noPlace = withLost(name, args, exec.sharedSearchRefusal(name, args), files === exec.files)
      if (noPlace) return { ...text(noPlace, true), summary: `${name} -> not searched: no folder everyone in the shared chat reads` }
      args = exec.sharedArgs(name, args)
      // the neutral step line only for the main AI's own call (a sub-agent's step is matched by its id, not here)
      const sharedNo = await exec.confirmSharedRead(name, args, { step: files === exec.files })
      if (sharedNo) return { ...text(sharedNo, true), summary: `${name} -> not read: ${sharedShort(sharedNo)} (shared chat)` }
    }
    exec.noteTaint(name, args)
    exec.noteRoomTool(name, args)
    // after a room read: anything that may change something waits for the person's yes (rooms/ai-tools.ts); a call
    // that also needs the wider-audience card below gets that one card (widenOf, or the tool's own widen: where it
    // saves, what it copies, where its bytes come from)
    const roomNo = await exec.confirmRoomChange(name, args, { widen: t.widen ? t.widen(args) : widenOf(name, args, (x) => exec.hwpTarget(x)), main: files === exec.files, send: t.sendsTo?.(args) ?? null })
    if (roomNo) return { ...text(roomNo, true), summary: `${name} -> ${roomShort(roomNo)} (after a room read)` }
    // what the AI sends leaves marks, so an address that a connection repeats back is not taken as the service's own
    // (tools/connection-urls.ts; before the call: its own answer is checked against them)
    recordSent(exec.rt.db, exec.spec.chatId, args)
    if (name === 'make_file' || name === 'edit_hwp') {
      // under skills/: the person confirms first (the file layer refuses the save otherwise)
      const no = await exec.confirmSkillWrite(name, args, files)
      if (no) return { content: [{ type: 'text', text: no.refusal }], isError: true, summary: no.summary }
    }
    if (name === 'make_file' && args && typeof args === 'object') {
      // the new file carries what the chat read, and the `source` file it is made from: asked before converting.
      // The images it embeds and its template are only known after parsing; make_file asks again for those
      // (ToolCtx.confirmWidening) before the file is placed.
      const a = args as { output?: unknown; source?: unknown }
      const refusal = typeof a.output === 'string' ? await exec.confirmWidening(a.output, typeof a.source === 'string' ? [a.source] : [], undefined, { tool: name, args, main: files === exec.files }) : null
      if (refusal) return { content: [{ type: 'text', text: refusal }], isError: true, summary: `make_file -> ${roomShort(refusal)} (wider audience)` }
    }
    if (name === 'edit_hwp' && args && typeof args === 'object') {
      // like write and edit: what the chat read may go where more people see it (asked before the worker runs); a new
      // file also carries the document it is made from
      const a = args as { output?: unknown; file_path?: unknown }
      // where the tool writes, as it decides it (the document's extension as the file layer resolves it: turn.ts hwpTarget)
      const target = exec.hwpTarget(a)
      const refusal = typeof target === 'string' ? await exec.confirmWidening(target, typeof a.output === 'string' && typeof a.file_path === 'string' ? [a.file_path] : [], undefined, { tool: name, args, main: files === exec.files }) : null
      if (refusal) return { content: [{ type: 'text', text: refusal }], isError: true, summary: `edit_hwp -> ${roomShort(refusal)} (wider audience)` }
    }
    // a call a room grant or [이번만] let through: checked again now that any card above has waited (chat/turn.ts)
    const again = await exec.recheckRoomCover(name, args, { main: files === exec.files })
    if (again) return { ...text(again, true), summary: `${name} -> ${roomShort(again)} (room)` }
    const out = await t.call(args, files)
    // what it came back with ("10 results", "Declined") and a service's error in its words, beside its step's line
    // (Step.outcome; docs/decisions/20261124-step-key-input.md): on the step of this very call, by its id
    if (out.stepOutcome) {
      const { detail, ...outcome } = out.stepOutcome
      exec.patchStepOf({ id: caller?.toolUseId ?? null, tool: name, agent: callerOf(files, exec.files) }, { ...(Object.keys(outcome).length ? { outcome } : {}), ...(detail ? { detail: exec.redact(detail) } : {}) })
    }
    // a read-only refusal of a registered tool (make_file, edit_hwp, save_url…): who can give write access (B2)
    const roText = out.isError ? out.content.map((c) => (c.type === 'text' ? c.text : '')).join('\n') : ''
    const ro = readOnlyFor(exec, roText)
    if (ro) out.content = [...out.content, { type: 'text', text: ro }]
    // what the call read (search passages, make_file's sources) counts now, as the file tools' reads do (afterFileTool):
    // a file of the person's own folder may carry outside content (turn.ts noteOwnReads) before the next card or memory
    exec.noteReads()
    exec.afterTool()
    // a new file left loose at the top of shared/, a group's folder or the team root: the server's note (chat/file-placement.ts)
    const placed = exec.placementNote(tools.has('move_files'))
    // a skill saved in a shared chat (make_file, edit_hwp into a skill folder): one quiet line in the answer
    const skillNote = name === 'make_file' || name === 'edit_hwp' ? exec.sharedSkillNote(name, args, !!out.isError) : null
    // who can open what it saved, from the real folder (chat/save-audience.ts); the main AI's own call, not a guest's,
    // and only where who_can_open is offered (no confidential chat, scheduled run, Slack question or template run)
    const audience = exec.audienceNote(files === exec.files && !guest && !whoCanOpenOff(exec))
    // a changed file that a room carries as a copy sent earlier: the room keeps the old one (chat/room-copies.ts)
    const copies = exec.roomCopies(files === exec.files && !guest)
    // a card auto mode approved during this call: the AI says so, never "you approved" (chat/always-allow.ts RAN_UNDER_AUTO)
    const auto = exec.autoNote()
    const note = [auto, placed, skillNote, audience, copies].filter(Boolean).join('\n')
    // the audit line (tool_events) never repeats a stored connection secret (integrations/connections/redact.ts), and
    // in a chat that read team chat rooms keeps of an address only its site (tools/audit-url.ts): admins read it
    const summary = exec.redact(out.summary ?? `${name} -> ${out.isError ? 'error' : 'ok'}`)
    return { content: note ? [...out.content, { type: 'text', text: note }] : out.content, isError: out.isError, summary: exec.roomsSeen ? hideUrls(summary) : summary, ...(out.beforeDelivery ? { beforeDelivery: out.beforeDelivery } : {}) }
  }
  /** the files copied into this chat by its creator, by the path they came from (chat-files-share.ts sharedCopyMap):
   * only in a chat shared with people now (not a project chat, not one made private again), else none */
  const copiesHere = () => (chatKindOf(exec) === 'people' ? sharedCopyMap(exec.rt.ctx, exec.spec.chatId, exec.spec.userId) : new Map() as ReturnType<typeof sharedCopyMap>)
  const set: ChatToolSet = {
    prompt,
    seen,
    context,
    stepLabel(name, input, locale, o) { try { return labels.get(name)?.(input, locale, o) ?? null } catch { return null } },
    card(name, input, locale) { try { return cards.get(name)?.(input, locale) ?? null } catch { return null } },
    connection: (name) => connections.has(name),
    readsOnly: (name, input) => readsOnly(name, input),
    list: () => [...tools.values()].map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
    has: (n) => tools.has(n),
    callStarted: () => exec.ownCallStarted(),
    stopped: () => (exec.chromeStopped ? CHROME_STOPPED : null),
    // the person's stored connection keys in what a tool saves (a file, an artifact, a name): hidden before every
    // other check, card and write (integrations/connections/hide-args.ts; QA TC-3041). write keeps a form the file it
    // overwrites already holds
    // a chat shared with people with its creator's files copied in: a path to such an original is the chat's copy for
    // everyone here, the creator too (chat/copy-paths.ts; plan 20261122-0503-shared-chat-copy-paths.md). The main AI
    // only: a sub-agent has no chat places (files/places.ts). Looked up again at every call (a share, a new copy)
    mapPaths: (name, args, caller) => {
      if (!exec.files || (caller && caller.files !== exec.files)) return args
      return mapCopyPaths(name, args, copiesHere()).args
    },
    // after a mapped call (mcp/protocol.ts): the creator's "users/<me>/q.xlsx" edited the chat's copy, never her team
    // file, so the AI says so (review of #355)
    mappedNote: () => tr('copyPathMapped', exec.spec.locale),
    hideKeys: (name, args) => {
      // a call to a connected service (an MCP tool, Gmail, Drive, Notion, api_request, Slack): every value, so the
      // card shows exactly what is sent and the service never gets the key (QA TC-3081)
      // Fails closed: a stored secret that cannot be read now stops the call (completeRedactorFor)
      if (outside.has(name)) {
        const r = completeRedactorFor(exec.rt.ctx, exec.spec.userId)
        if (!r) throw new KeyRefusal(UNCHECKED_REFUSAL, 'stored keys could not be read')
        return hideAllArgs(args, r)
      }
      if (!KEY_HIDING_TOOLS.includes(name)) return { args, hidden: false }
      return hideKeysInArgs(name, args, exec.storedRedactor(), (p) => exec.rt.files.textNow(exec.livePrincipal(), p))
    },
    async call(name, args, caller) {
      // the chat file's newest version before the call: a refusal after a save never says "nothing was saved"
      const before = name === 'edit_office' || name === 'edit_pdf' || name === 'edit_hwp' ? officeVersionPlace(args, name) : null
      const headBefore = before ? chatHeadId(exec, before) : null
      const out = await callTool(name, args, caller)
      // an in-place change of a chat file (edit_office, edit_pdf without output) that did not go through: the result says
      // what the file is now, whichever check refused it (QA TC-7039: the AI told people a test slide was "the original")
      if (!out.isError || (name !== 'edit_office' && name !== 'edit_pdf' && name !== 'edit_hwp')) return out
      const at = officeVersionPlace(args, name)
      const state = at ? chatFileState(exec, caller?.files ?? exec.files, at, headBefore) : null
      return state ? { ...out, content: [...out.content, { type: 'text', text: state }] } : out
    },
    afterFileTool: (name, isError, args, text, caller, images) => {
      // a personal skill saved or fixed: its step says so, with 보기 and 되돌리기 (chat/personal-skills.ts)
      afterSkillWrite(exec, name, args, isError, { id: caller?.toolUseId ?? null, agent: callerOf(caller?.files, exec.files) })
      // a skill save's approval is for that call only, saved or not (skills/guard.ts); so is a scheduled run's claim on
      // a path (chat/schedule-cover.ts)
      exec.dropSkillApproval(name, args)
      exec.releaseScheduleCover(name, args)
      exec.noteTaint(name, args); exec.noteRoomTool(name, args); exec.noteReads(); exec.afterTool()
      const filePath = (args as { file_path?: unknown } | null)?.file_path
      if (!isError && name === 'read' && typeof filePath === 'string')
        recordSkillRead(exec.rt.db, exec.rt.files, exec.livePrincipal(), exec.id, filePath)
      // a read-only refusal: who can give write access, and the person's own folder (B2, policy/refusal.ts); the
      // tool's own text stays as it is (the same for every caller)
      if (isError && text) { const ro = readOnlyFor(exec, text); if (ro) return ro }
      // a place this person's own earlier answers in this chat read and the folder rules no longer let them read: the
      // access ended, who can give it again, and what was read stays true (S-118)
      // (a sub-agent's call gets the line too, without using up the main AI's once a turn)
      const lost = lostAccessFor(exec, name, isError, args, text, !caller || caller.files === exec.files ? lostNoted : subLostNoted)
      if (lost && isError) return lost
      // "not found or no access" on a team project the person is not in: they are not a member (the same for a missing
      // project; policy/refusal.ts projectNotFoundNote). A guest's AI says who invited them instead (guestSection).
      if (isError && text && !guest) { const pn = notMemberFor(exec, text); if (pn) return pn }
      // a skill saved in a shared chat: one quiet line in the answer that the people here can see it
      const skillNote = exec.sharedSkillNote(name, args, isError)
      // a new skill's SKILL.md saved with held files on its card: write them again unchanged (chat/skill-held.ts)
      const heldNote = exec.heldSaveNote(name, args, isError)
      const placed = exec.placementNote(tools.has('move_files'))
      // a search of the team files by the main AI (a sub-agent has no rooms tool): the person's rooms that mention the
      // same words, counted (chat/room-hint.ts); only where the rooms tool is offered (never a shared, confidential,
      // draft, template or guest chat) and a room read stays in this chat (no scheduled run, Slack or side chat)
      const main = !caller || caller.files === exec.files
      const rooms = name === 'grep' && !isError && main && !guest && hintsHere(exec, tools.has('rooms')) ? roomHint(exec, (args as { pattern?: unknown } | null)?.pattern) : null
      // the version an edit keeps, a Hangul document that cannot be changed here (chat/file-notes.ts), once a turn
      // the main AI's own call only: a sub-agent reports to it (its Word copy would be a second one), and a guest has no
      // Files screen with a version history
      const dataDate = main && !guest ? dataDateFor(name, isError, args) : null
      const fact = !main || guest ? null : fileNoteOnce(exec, fileNote({ name, isError, args, text, hangulOff: () => !hwpWritingOn(exec.rt.ctx), makeFile: tools.has('make_file') }), exec.spec.locale)
      // a shared project chat's search that stayed in the project folder: that it did, and how to look further, once
      // (the main AI's own call: a sub-agent's search must not use up the one note: review finding 5)
      const scope = main && !isError && args && typeof args === 'object' && projectOnly.has(args) ? exec.projectSearchNote() : null
      // who can open what it saved, from the real folder (chat/save-audience.ts), with who_can_open's gates
      const audience = exec.audienceNote(main && !guest && !whoCanOpenOff(exec))
      // a search that found nothing while a file of that name is in the person's trash (chat/trash-hint.ts, QA TC-7242)
      const trashed = name === 'glob' && !isError && main && !guest && !exec.shared && !exec.restricted && !exec.templateRun && !exec.otherAuthors && hintsHere(exec, true) && text?.startsWith('No files found') ? trashHint(exec.rt.ctx, exec.spec.userId, (args as { pattern?: unknown } | null)?.pattern, exec.spec.locale) : null
      // a changed file that a room carries as a copy sent earlier: the room keeps the old one (chat/room-copies.ts)
      const copies = exec.roomCopies(main && !guest)
      // a shared chat's search or listing that left out places some of its people cannot open: how many, never which
      const left = !isError && args && typeof args === 'object' ? SEARCH_LEFT_OUT.get(args)?.count ?? 0 : 0
      const leftNote = left > 0 ? searchLeftOutNote(left) : null
      // a card auto mode approved during this call (a save where more people see: confirmWidening)
      const auto = exec.autoNote()
      return [auto, lost, placed, skillNote, heldNote, rooms, fact, dataDate, scope, leftNote, audience, trashed, copies].filter(Boolean).join('\n') || undefined
    },
    // edit_files (mcp/protocol.ts): after a room read one card for the whole batch, before its first file
    beforeBatch: async (name, args) => {
      // a chat place among its files: no file tool edits one (files/service.ts placeWriteRefusal), so the batch is refused
      // before its card asks the person (one room card for the whole batch)
      // (an existing chat file goes on: each file runs as its own edit, which saves a new version of it: P4)
      const paths = (args as { file_paths?: unknown } | null)?.file_paths
      const place = Array.isArray(paths) ? paths.map((p) => placeArg('edit', { file_path: p })).find((pl) => pl && !chatVersionPlace(pl)) : null
      if (place) return { refusal: `Not done (${name}): ${placeWriteRefusal(place)} Leave it out of file_paths; nothing was changed.`, summary: `${name} -> refused: chat place` }
      const no = await exec.confirmRoomChange(name, args)
      return no ? { refusal: no, summary: `${name} -> ${roomShort(no)} (after a room read)` } : null
    },
    // edit_files names a chat file once however it is spelled (chat:files/<id>/…, an older version's id, its name):
    // an edit run twice would apply a replacement whose new text holds the old one again
    batchKey: (p) => {
      const place = placeArg('edit', { file_path: p })
      if (!chatVersionPlace(place)) return null
      try { return chatPlaces(exec, exec.files).head(place.id, place.name ?? '').path } catch { return null }
    },
    // a shared project chat: its sub-folders some of its people may not open are not there in any call (QA TC-4945)
    hiddenFolders: () => exec.sharedHiddenScope(),
    beforeFileTool: async (name, args, caller) => {
      if (exec.profileDraft) return { refusal: DRAFT_FILE_REFUSAL, summary: `${name} -> refused: company profile draft (no team files)` }
      if (exec.skillDraft) return { refusal: SKILL_DRAFT_FILE_REFUSAL, summary: `${name} -> refused: team skill draft (no team files)` }
      if (exec.shareJudge) return { refusal: SHARE_JUDGE_REFUSAL, summary: `${name} -> refused: skill share judgement (no team files)` }
      if (exec.teamIconAi) return { refusal: TEAM_ICON_REFUSAL, summary: `${name} -> refused: team logo task (no team files)` }
      if (exec.fileRank) return { refusal: FILE_RANK_REFUSAL, summary: `${name} -> refused: team file picks (no team files)` }
      if (exec.artifactEdit) return { refusal: EDIT_SESSION_REFUSAL, summary: `${name} -> refused: artifact edit session (no team files)` }
      // a skill share's merge: read, write and edit of exactly the team skills it merges into; write and edit go on to the
      // skill-write card below like anywhere else
      if (exec.shareMerge && !mergeAllows(exec, name, args)) return { refusal: SHARE_MERGE_REFUSAL, summary: `${name} -> refused: skill share merge (only its team skills)` }
      const refusal = templateToolRefusal(exec.rt.ctx, exec.spec.userId, exec.id, name, args, templateWrites)
      if (refusal) return { refusal, summary: 'scheduled template scope refused' }
      // a scheduled run in a shared chat others wrote in: writes only in its save folder or the maker's own folder
      const runWrite = steerableWriteRefusal(exec.rt.db, exec.spec.turnId, name, args, RUN_WRITES)
      if (runWrite) return { refusal: runWrite, summary: `${name} -> refused: scheduled run in a shared chat writes only in its own places` }
      // a shared project chat: grep and glob without a path look in the project folder (the call's own arguments are
      // changed: the file tool reads these); what the call would read that some of the chat's people cannot read waits
      // for the person's yes (chat/turn.ts confirmSharedRead)
      // a read of the chat's work folder (devenv/work-files.ts) names no team path: in a shared chat what a run there may
      // read joins the answer's record first, with who sees the chat now (as a command does), and the chat is its
      // source; no read card (everyone here sees that folder's people's view)
      // write or edit of a chat place (chat:files/…, chat:work/…): the file tool refuses it (files/service.ts callPlace),
      // so it is refused here, before any card asks the person about it (a room card, a skill card, the widening card)
      // An existing chat file is the exception (P4, chat/chat-file-write.ts): a new version of it, after the same checks
      // here before any card (who may change it in this turn, the file itself), and the cards below as for any save.
      // a person's own skills folder: one SKILL.md of text, under the auto-memory rules (chat/personal-skills.ts), before
      // any card
      const skillNo = await beforeSkillWrite(exec, name, args, !caller || caller.files === exec.files)
      if (skillNo) return { refusal: skillNo, summary: `${name} -> not saved: personal skill` }
      const writePlace = name === 'write' || name === 'edit' ? placeArg(name, args) : null
      if (writePlace && !chatVersionPlace(writePlace)) return { refusal: `Not done (${name}): ${placeWriteRefusal(writePlace)}`, summary: `${name} -> refused: chat place` }
      if (writePlace) {
        const no = chatVersionRefusal(exec, caller?.files ?? exec.files, writePlace, name === 'write' ? 'write' : 'edit')
        if (no) return { refusal: `Not done (${name}): ${no}`, summary: `${name} -> refused: chat file not changed here` }
      }
      const work = exec.workRead(name, args)
      // (no work folder yet: the read itself refuses, and nothing is made here)
      if (work && exec.shared && exec.files.workFolder?.()) {
        if (!(caller ? caller.files === exec.files : true)) return { refusal: NO_WORK_WORDS.helper, summary: `${name} -> refused: work folder (sub-agent)` }
        const d = exec.devEnv
        // a shared project chat: its runs' space (the project folder) with its scratch folder (srt/runner.ts scratchOf)
        const space = d?.shared ? spaceOf(exec.rt.ctx, { userId: exec.spec.userId, chatId: exec.spec.chatId, project: d.project ? { id: d.project.id, folderPath: d.project.folderPath } : null, shared: d.shared }) : null
        if (!space || !noteSharedReads(exec.rt.ctx, space)) return { refusal: workUnavailableText(exec.files.workWhy?.()), summary: `${name} -> refused: work folder not recorded (shared chat)` }
        addSources(exec.rt.db, exec.spec.chatId, [{ type: 'chat', id: exec.spec.chatId }])
      }
      if (exec.shared && !work) {
        // a glob whose pattern names the folder: that folder as its path first (QA TC-7041; the file tool reads these
        // arguments, so they are changed in place)
        const lifted = exec.liftGlobPath(name, args)
        if (lifted !== args) Object.assign(args as object, lifted)
        const noPlace = withLost(name, args, exec.sharedSearchRefusal(name, args), caller ? caller.files === exec.files : true)
        if (noPlace) return { refusal: noPlace, summary: `${name} -> not searched: no folder everyone in the shared chat reads` }
        if (SEARCH_TOOLS.has(name) && args && typeof args === 'object') {
          // a project chat's search in the project folder (no path, or a path in it): its result says it looked only
          // there (afterFileTool; AI scenario FIND-01.project also named the project folder itself)
          if (exec.shared.kind === 'project' && inProjectOnly((args as { path?: unknown }).path, exec.shared.project.folder_path)) projectOnly.add(args)
          // "/" in a project chat: every team folder the asker can open, never their own folder (SKIP_OWN)
          if (exec.shared.kind === 'project' && wholeTeamPath((args as { path?: unknown }).path)) SKIP_OWN.add(args)
          Object.assign(args, exec.sharedArgs(name, args))
        }
        // a search or listing in a folder everyone here can open: what some of them cannot open below it is left out of
        // this call, with no card (chat/turn.ts sharedSearchLeftOut; mcp/protocol.ts runs the call with it hidden, and
        // afterFileTool says how many)
        const leftOut = args && typeof args === 'object' ? exec.sharedSearchLeftOut(name, args) : null
        if (leftOut) SEARCH_LEFT_OUT.set(args as object, leftOut)
        const sharedNo = await withMoreHiddenFolders(leftOut?.scope ?? null, () => exec.confirmSharedRead(name, args, { step: !caller || caller.files === exec.files }))
        if (sharedNo) return { refusal: sharedNo, summary: `${name} -> not read: ${sharedShort(sharedNo)} (shared chat)` }
      }
      recordSent(exec.rt.db, exec.spec.chatId, args)
      // after a room read: a write or edit waits for the person's yes on a card first (rooms/ai-tools.ts); one that
      // also needs the wider-audience card below gets that one card
      const roomNo = await exec.confirmRoomChange(name, args, { widen: widenOf(name, args, (x) => exec.hwpTarget(x)), main: !caller || caller.files === exec.files })
      if (roomNo) return { refusal: roomNo, summary: `${name} -> ${roomShort(roomNo)} (after a room read)` }
      if (name !== 'write' && name !== 'edit') return null
      // skills/ first (team skills and rules: the person confirms what changes), then the wider-audience check
      const no = await exec.confirmSkillWrite(name, args, caller?.files)
      if (no) return no
      const p = (args as { file_path?: unknown } | null)?.file_path
      const widen = typeof p === 'string' ? await exec.confirmWidening(p, [], undefined, { tool: name, args, main: !caller || caller.files === exec.files }) : null
      // refused after the skill card: its approval goes with the call (afterFileTool drops it after a save)
      if (widen) { exec.dropSkillApproval(name, args); return widen }
      // a call a room grant or [이번만] let through: checked again now that any card above has waited (chat/turn.ts)
      const again = await exec.recheckRoomCover(name, args, { main: !caller || caller.files === exec.files })
      if (again) exec.dropSkillApproval(name, args)
      return again ? { refusal: again, summary: `${name} -> ${roomShort(again)} (room)` } : null
    },
  }
  // a skill save's approval (make_file, edit_hwp) is for its call only: dropped when the call ends, saved or not
  // (skills/guard.ts; a failed call left one for the rest of the turn)
  const run = set.call
  set.call = async (name, args, caller) => { try { return await run(name, args, caller) } finally { exec.dropSkillApproval(name, args); exec.releaseScheduleCover(name, args) } }
  // a safety card of these tools waits inside the call first (an answer is the call's own result); still open after the
  // wait it waits after the answer ends (chat/open-questions.ts; TurnExec.cardLater): the call ends having done nothing,
  // and the AI is told the card still waits and goes on with the rest; the next turn runs the call again with the answer
  // (a connected service's tools too: each asks before it reaches the service, docs/decisions/20261122-late-card-answer-
  // resumes.md; not connection_result, whose answer is kept for its own turn only, nor find_tools, which asks nothing)
  const cardLaterTool = (name: string, args: unknown): boolean => (CARD_LATER_TOOLS.has(name) && fileLaterSafe(exec, name, args)) || (serviceTools.has(name) && !NOT_LATER.has(name))
  const once = set.call
  set.call = async (name, args, caller) => {
    const track = cardLaterTool(name, args) && (caller?.files ?? exec.files) === exec.files
    // each call in its own context: a card raised by another call running beside it is never kept with this one
    // (a test's stand-in turn without runAsCall: no tracking, the card waits inside the call)
    if (!exec.runAsCall) return once(name, args, caller)
    if (!track) return exec.runAsCall(null, () => once(name, args, caller), name)
    const call = { name, args, deferred: null as string | null }
    const out = await exec.runAsCall(call, () => once(name, args, caller), name)
    if (!call.deferred) return out
    exec.markCallWaiting(name)
    return { ...text(JSON.stringify({ waiting_for_user: true, note: cardLaterNote(name) })), summary: `${name} -> waits for the user's card (runs again with their answer)` }
  }
  // ...and the file tools whose checks and cards run in mcp/protocol.ts (write, edit): the same, for the main AI's own
  // call (never a file of an edit_files batch: protocol.ts calls this only for a call of its own)
  set.callWaiting = () => !!exec.callNow?.deferred
  set.fileCallLater = async (name, args, caller, run, waiting) => {
    if (!exec.runAsCall) return run()
    if (!(CARD_LATER_TOOLS.has(name) && fileLaterSafe(exec, name, args) && (caller?.files ?? exec.files) === exec.files)) return exec.runAsCall(null, run, name)
    const call = { name, args, deferred: null as string | null }
    // (the tool's name is the cards' group key, turn.ts batchKeyed: without it write and edit cards never grouped)
    const out = await exec.runAsCall(call, run, name)
    if (!call.deferred) return out
    exec.markCallWaiting(name)
    return waiting(JSON.stringify({ waiting_for_user: true, note: cardLaterNote(name) }))
  }
  return set
}

/**
 * May this file tool's card wait after the answer ends (docs/decisions/20261123-fewer-asks-b5.md)? A call that runs
 * again in the next turn runs before the engine resumes its session, so a whole-file replace there has no read of the
 * file it replaces (files/service.ts readForReplace): write and make_file only for a NEW file (nothing at the path the
 * tool writes, as the person sees it now); edit always (an edit goes by the chat's earlier read of that very version).
 * Any other tool of CARD_LATER_TOOLS: yes. A check that fails: no (the card waits inside the call as before).
 */
export function fileLaterSafe(exec: TurnExec, name: string, args: unknown): boolean {
  if (name !== 'write' && name !== 'make_file') return true
  try {
    const a = args && typeof args === 'object' && !Array.isArray(args) ? args as Record<string, unknown> : {}
    const raw = name === 'write' ? a.file_path : a.output
    if (typeof raw !== 'string' || !raw.trim() || isReservedPlace(raw)) return false
    const p0 = savePathArg(raw)
    const out = name === 'make_file' ? [OUTPUT_PATH_OF.make_file!(p0, a)].flat() : [p0]
    const me = exec.livePrincipal()
    return out.every((p) => !authorize(exec.rt.files.fx, exec.rt.files.rules(), me, p, 'write', { mustExist: false, createDirs: true }).exists)
  } catch { return false }
}

/** Where a call's wider-audience check (below the room card) saves, and the files it copies bytes from: the same
 * arguments as the checks in call() and beforeFileTool (write and edit: the file; make_file: its output and source;
 * edit_hwp: the new file and the document, or the document itself). undefined for any other tool. */
/** the integrations provider's tools that never wait after the answer: connection_result, find_tools and service_guide
 * (integrations/connections/tools.ts CONNECTION_RESULT, FIND_TOOLS, SERVICE_GUIDE; pinned by tests/unit/b-late-card-answer.test.ts) */
export const NOT_LATER: ReadonlySet<string> = new Set(['connection_result', 'find_tools', 'service_guide'])

export function widenOf(name: string, args: unknown, hwpTarget?: (args: unknown) => string | null): WidenOf | undefined {
  const a = args && typeof args === 'object' && !Array.isArray(args) ? args as Record<string, unknown> : null
  if (!a) return undefined
  if (name === 'write' || name === 'edit') return typeof a.file_path === 'string' ? { target: a.file_path, extra: [] } : undefined
  // make_file: its source and template are both copied into the output (one card for both, QA TC-4948)
  if (name === 'make_file') return typeof a.output === 'string' ? { target: a.output, extra: [a.source, a.template].filter((x): x is string => typeof x === 'string') } : undefined
  if (name === 'edit_hwp') {
    const target = hwpTarget ? hwpTarget(a) : typeof a.output === 'string' ? hwpOutputPath(a.output, typeof a.file_path === 'string' ? a.file_path : '') : a.file_path
    // its pictures' bytes go into the result too (a new version of the document as well)
    const pics = Array.isArray(a.changes) ? a.changes.flatMap((c) => { const img = (c as { image?: unknown })?.image; return typeof img === 'string' ? [img] : [] }) : []
    return typeof target === 'string' ? { target, extra: [...(typeof a.output === 'string' && typeof a.file_path === 'string' ? [a.file_path] : []), ...pics] } : undefined
  }
  // stamp_pdf (tools/stamp-pdf.ts) with an output: the stamped copy carries the PDF's and the picture's bytes; asked
  // here so that after a room read its room card and its wider-audience card are one card (the tool's own check then
  // finds this yes). Without an output it saves a new name next to the PDF, which only the tool knows: its own card
  const stampOut = name === 'stamp_pdf' ? stampOutputOf(a.output) : null
  if (stampOut !== null && typeof a.file_path === 'string') {
    return { target: stampOut, extra: [...(stampOut === a.file_path.trim() ? [] : [a.file_path]), ...(typeof a.image === 'string' ? [a.image] : [])] }
  }
  // comment_docx (tools/comment-docx.ts): the document itself, or a new .docx made from it
  if (name === 'comment_docx' && typeof a.file_path === 'string') return typeof a.output === 'string' ? { target: commentDocxOutput(a.output), extra: [a.file_path] } : { target: a.file_path, extra: [] }
  // edit_office (tools/edit-office.ts): the file itself, or a new file made from it; a replaced or inserted picture's bytes too
  if (name === 'edit_office' && typeof a.file_path === 'string') {
    const pics = Array.isArray(a.changes) ? a.changes.flatMap((c) => { const x = c as { replace_picture?: { image?: unknown }; insert_picture?: { image?: unknown } }; const img = x?.replace_picture?.image ?? x?.insert_picture?.image; return typeof img === 'string' ? [img] : [] }) : []
    return typeof a.output === 'string' ? { target: editOfficeOutput(a.output, a.file_path), extra: [a.file_path, ...pics] } : { target: a.file_path, extra: pics }
  }
  // edit_pdf (tools/pdf-tools.ts) on a file of this chat without output: a new version of it, carrying what it inserts
  // (another PDF, a picture). A team PDF's result is a new name only the tool knows: its own card
  if (name === 'edit_pdf' && typeof a.file_path === 'string' && officeVersionPlace(a, name)) {
    const extra = Array.isArray(a.operations) ? a.operations.flatMap((o) => {
      const op = o as { insert_pdf?: { file?: unknown }; stamp_image?: { image?: unknown } }
      const f = op?.insert_pdf?.file ?? op?.stamp_image?.image
      return typeof f === 'string' ? [f] : []
    }) : []
    return { target: a.file_path, extra }
  }
  return undefined
}

/** A merge chat's file call: read, write or edit, on one of the team skill files it merges into (the path as the file
 * layer resolves it for this person: its letter case and Unicode form). Anything else is refused. */
function mergeAllows(exec: TurnExec, name: string, args: unknown): boolean {
  if (name !== 'read' && name !== 'write' && name !== 'edit') return false
  const p = (args as { file_path?: unknown } | null)?.file_path
  if (typeof p !== 'string' || !p.trim()) return false
  const targets = mergeTargets(exec.shareMerge!)
  let rel: string
  try { rel = authorize(exec.rt.files.fx, exec.rt.files.rules(), exec.livePrincipal(), p, name === 'read' ? 'read' : 'write', { mustExist: name !== 'write' }).rel } catch { return false }
  return targets.has(rel.normalize('NFC'))
}

/** B2's note after a policy refusal "Access denied: read-only…" (only that: never another tool's or a connection's
 * text that happens to say so). A project's creator is mentioned only when the person may read that project folder, and
 * named only where everyone who sees the answer may: in a shared chat the answer reaches all of them, so only when every
 * one of them may read that folder (roomReadable; none known: never), else "the project's creator". */
export function readOnlyFor(exec: Pick<TurnExec, 'rt' | 'livePrincipal' | 'spec' | 'shared' | 'roomReadable'> & { restricted?: boolean }, text: string): string | null {
  if (!text.startsWith('Access denied: read-only')) return null
  const rules = exec.rt.files.rules(), me = exec.livePrincipal()
  const group = !!exec.shared
  return readOnlyNote(exec.rt.db, text, exec.spec.locale, {
    userId: exec.spec.userId, sees: (segs) => atLeast(rules.access(me, segs), 'read'), button: answerHasButtons(exec),
    nameable: (segs) => !group || !!exec.roomReadable?.(segs.join('/')),
  })
}

/** The team folder a path is in: groups/<g>, projects/<p>, users/<u>; elsewhere (shared/…) the highest folder on the
 * path that `closed` says is closed to the person (losing only shared/재무 names shared/재무, not shared, which they
 * still open), else its first folder */
const teamPlaceOf = (rel: string, closed: (p: string) => boolean): string => {
  const segs = rel.split('/').filter((x) => x && x !== '.')
  const top = segs[0]?.normalize('NFC').toLowerCase()
  if (top === 'groups' || top === 'projects' || top === 'users') return segs.slice(0, 2).join('/')
  for (let i = 1; i < segs.length; i++) { const p = segs.slice(0, i).join('/'); if (closed(p)) return p }
  return segs.slice(0, 1).join('/')
}
const placeKey = (p: string) => p.normalize('NFC').toLowerCase()
const relOf = (p: string) => p.replace(/\\/g, '/').split('/').filter((x) => x && x !== '.').join('/')

/**
 * S-118: a file tool's answer about a place this person's own earlier answers in this chat read (the chat_reads rows
 * of their turns on this branch, TurnFiles.carried, and this answer's own reads) that the folder rules no longer let
 * them read: "not found or no access" on a path in that team folder, or a search (glob, grep) whose scope covers it
 * (once a turn per place, `noted`). Decided on the rules only, never on whether the path exists. Also a folder of a
 * group the person left lately and named themselves (leftGroupPlaces: no answer here ever read it, QA TC-b4s), for a
 * refusal there, a search for it or a listing above it. Null otherwise; a guest gets neither (no carried reads, no
 * groups).
 */
export function lostAccessFor(exec: Pick<TurnExec, 'rt' | 'livePrincipal' | 'spec' | 'files'> & Partial<Pick<TurnExec, 'shared' | 'otherAuthors'>>, name: string, isError: boolean, args: unknown, text: string | undefined, noted: Set<string>): string | null {
  const earlier = [...(exec.files.carried?.hashes.keys() ?? []), ...exec.files.allReads.keys()]
  // (a call that can carry the fact at all: a refusal, a search or a listing; anything else needs no look-up below)
  if (!isError && !SEARCH_TOOLS.has(name) && name !== 'list') return null
  // other people read this chat's answers: never that a named person's access changed
  const shared = !!exec.shared || !!exec.otherAuthors
  let me: Principal
  try { me = exec.livePrincipal() } catch { return null }
  const rules = exec.rt.files.rules(), fx = exec.rt.files.fx
  const real = (segs: string[]) => { const w = walk(fx.root, segs, fx.caseInsensitive); return [...w.actual, ...w.missing] }
  // (the folder rules, the access a group or folder permission gives; folder shares live only under users/, which is
  // left out below, and a file shared one by one that the person still opens is not lost)
  const gone = (rel: string) => { try { return !atLeast(rules.access(me, real(rel.split('/').filter(Boolean))), 'read') } catch { return false } }
  const granted = (rel: string) => { try { return !!exec.rt.files.shared?.at(me, rel) } catch { return false } }
  // the earlier reads' places, as their reads named them (the first spelling wins); never a personal folder (users/…:
  // one's own is never lost, another's is reached only through a share) or a chat place (chat:files/…)
  const places = new Map<string, string>()
  for (const r of earlier) {
    const rel = relOf(r), pl = teamPlaceOf(rel, gone)
    if (!pl || pl.includes(':') || pl.split('/')[0]!.normalize('NFC').toLowerCase() === 'users' || places.has(placeKey(pl))) continue
    if (!gone(rel) || granted(rel)) continue
    places.set(placeKey(pl), pl)
  }
  // ...and the folders of a group this person left lately that they named themselves in this chat (QA TC-b4s, S-118: a
  // shared chat's first answer never read groups/영업, so no earlier read named it, and every later search and listing
  // said nothing about it)
  const left = new Map<string, string>()
  // (a guest is in no group: never "you were in a group")
  if (me.role !== 'guest') for (const pl of leftGroupPlaces(exec, me.id, gone, granted)) if (!places.has(placeKey(pl))) left.set(placeKey(pl), pl)
  if (!places.size && !left.size) return null
  // a search a shared chat refused for having no path ("Not searched: … needs a folder", peopleSearchPlace): it would
  // have looked everywhere, so it covers the lost place like a path-less search (TC-b3s-22: after the refusal the AI
  // searched other folders, listed "/" and "groups" and asked for a path, never told that access had ended)
  const refusedSearch = isError && SEARCH_TOOLS.has(name) && !!text?.startsWith('Not searched:')
  if (isError && !refusedSearch) {
    const m = text ? /Access denied: not found or no access: '([^']*)'/.exec(text) : null
    if (!m) return null
    const rel = relOf(m[1]!)
    const place = places.get(placeKey(teamPlaceOf(rel, gone)))
    if (rel && !place) {
      // a path in a folder of a group they left (or below it): that folder's fact, once a turn
      const k = placeKey(rel)
      const hit = [...left].filter(([pk]) => !noted.has(pk) && (k === pk || k.startsWith(pk + '/')))
      if (!hit.length || !gone(rel)) return null
      for (const [pk] of hit) noted.add(pk)
      return leftGroupNote(exec.rt.db, hit.map(([, pl]) => pl), exec.spec.locale, { shared })
    }
    if (!rel || !place || !gone(rel) || !gone(place)) return null
    // the very file, still the version read: the file service already said its access ended (files/moved.ts)
    // (who can restore it, named: the file service's own line says only "whoever manages the folder")
    // (in a shared chat the full shared note: it says not to tell others that this person's access changed)
    if (text!.includes('but this person can no longer open it') && !shared) return `${regrantLine(exec.rt.db, place, exec.spec.locale)} ${KEEP_READ_LINE}`
    return lostAccessNote(exec.rt.db, [place], exec.spec.locale, { shared })
  }
  // (a listing of a folder above the place, "/" or "groups", looks where it was: it counts like a search there; a
  // listing of the place itself is refused and answered above)
  const listing = name === 'list' && !isError
  if ((!SEARCH_TOOLS.has(name) && !listing) || !args || typeof args !== 'object') return null
  const a = args as { path?: unknown; pattern?: unknown }
  const scope = refusedSearch ? '' : !noSearchPath(a.path) && !wholeTeamPath(a.path) ? relOf(String(a.path)) : name === 'glob' ? relOf(globFolderPrefix(args)?.path ?? '') : ''
  const k = placeKey(scope)
  // (a listing looks only below its folder: one inside the place, still open through a deeper grant, is not it: review)
  const covers = (pk: string) => !k || pk.startsWith(k + '/') || (!listing && (pk === k || k.startsWith(pk + '/')))
  const hit = [...places].filter(([pk]) => !noted.has(pk) && covers(pk)).filter(([, pl]) => gone(pl))
  // a folder of a group they left and named: a search for it (its name in the pattern or the folder searched), a listing
  // of a folder above it ("/", "groups"), or a search a shared chat refused for having no path (QA TC-b4s searched
  // "영업" in shared, then listed groups); not any search of the answer, which may be about something else (review)
  const askedFor = (pl: string) => {
    if (refusedSearch) return true
    const own = pl.split('/').pop()!.normalize('NFC').toLowerCase()
    const said = [a.pattern, (a as { query?: unknown }).query, a.path].filter((x): x is string => typeof x === 'string').join(' ').normalize('NFC').toLowerCase()
    if (said.includes(own)) return true
    return listing && (!k || placeKey(pl).startsWith(k + '/'))
  }
  const leftHit = [...left].filter(([pk, pl]) => !noted.has(pk) && askedFor(pl))
  if (!hit.length && !leftHit.length) return null
  for (const [pk] of [...hit, ...leftHit]) noted.add(pk)
  return [hit.length ? lostAccessNote(exec.rt.db, hit.map(([, pl]) => pl), exec.spec.locale, { shared }) : null,
    leftHit.length ? leftGroupNote(exec.rt.db, leftHit.map(([, pl]) => pl), exec.spec.locale, { shared }) : null].filter(Boolean).join('\n')
}

/** How long after someone left a group its folders still get the lost-access fact (S-118): long enough for the chats
 * of that week, short enough that an old move is not news. */
const LEFT_GROUP_DAYS = 30
/** The person's latest messages in the chat read for the folder's name: this turn's and the one before it. */
const LEFT_GROUP_MESSAGES = 2
/** Korean particles and words that may follow a folder's name in a message (folder, team, group; the particles 은 는
 * 가 을 를 의 에 도 로 와 과; not 이, which starts too many words: 영업이익): a name followed by any other letter is another word ("영업일", "인사말") */
const AFTER_NAME = /^(?:$|[^\p{L}\p{N}]|\uD3F4\uB354|\uD300|\uBD80\uC11C|[\uC740\uB294\uAC00\uC744\uB97C\uC758\uC5D0\uB3C4\uB85C\uC640\uACFC])/u

/** Is the folder name `own` written as a word of its own in `said` (both NFC lower case)? */
export function namesFolder(said: string, own: string): boolean {
  for (let i = said.indexOf(own); i >= 0; i = said.indexOf(own, i + 1)) {
    const before = i > 0 ? said[i - 1]! : ''
    if (before && /[\p{L}\p{N}]/u.test(before)) continue
    if (AFTER_NAME.test(said.slice(i + own.length))) return true
  }
  return false
}

/**
 * The team folders a group rule opens (read or write) for a group this person left within LEFT_GROUP_DAYS and is not
 * back in (group_member_since.left_at; one edit of a group deletes and adds back within seconds, which keeps no
 * left_at), that were open to the group before they left (a rule or folder made later was never theirs), that the rules
 * no longer let them read and no share opens, and whose own name (the folder's last part) the person wrote as a word of
 * its own in this turn's message or the one before. Naming it themselves is what makes saying it reveal nothing new, also to the others
 * in a shared chat. [] on any failure.
 */
export function leftGroupPlaces(exec: Pick<TurnExec, 'rt' | 'spec'>, userId: string, gone: (rel: string) => boolean, granted: (rel: string) => boolean): string[] {
  try {
    const since = new Date(Date.now() - LEFT_GROUP_DAYS * 86400000).toISOString()
    // (the group's own folder, groups.folder_id, and any folder a rule opens for the group; each from before they left)
    const rows = exec.rt.db.query(`WITH left_groups AS (SELECT s.group_id, s.left_at FROM group_member_since s
        WHERE s.user_id = ?1 AND s.left_at IS NOT NULL AND s.left_at >= ?2
          AND NOT EXISTS (SELECT 1 FROM group_members gm WHERE gm.group_id = s.group_id AND gm.user_id = s.user_id))
      SELECT f.path AS path FROM left_groups l JOIN groups g ON g.id = l.group_id JOIN folders f ON f.id = g.folder_id
        WHERE f.created_at <= l.left_at
      UNION SELECT f.path FROM left_groups l JOIN folder_rules r ON r.subject_type = 'group' AND r.subject_id = l.group_id
        AND r.access IN ('read', 'write') AND r.updated_at <= l.left_at JOIN folders f ON f.id = r.folder_id`).all(userId, since) as { path: string }[]
    if (!rows.length) return []
    // the person's own words now: this turn's message and the one before it ("영업 폴더 단가표 열어줘", then "다시 해 봐")
    const spec = exec.spec as { chatId?: string }
    const said = (exec.rt.db.query(`SELECT m.content FROM messages m JOIN chats c ON c.id = m.chat_id WHERE m.chat_id = ? AND m.role = 'user'
        AND (m.author_id = ? OR (m.author_id IS NULL AND c.user_id = ?)) ORDER BY m.created_at DESC, m.id DESC LIMIT ?`).all(spec.chatId ?? '', userId, userId, LEFT_GROUP_MESSAGES) as { content: string }[])
      .map((r) => r.content).join('\n').normalize('NFC').toLowerCase()
    if (!said) return []
    const out: string[] = []
    for (const r of rows) {
      const rel = relOf(r.path)
      const top = rel.split('/')[0]?.normalize('NFC').toLowerCase()
      const own = rel.split('/').pop()?.normalize('NFC').toLowerCase() ?? ''
      // never a personal folder (users/…: reached only through a share) or a name too short to tell apart
      if (!rel || top === 'users' || [...own].length < 2 || !namesFolder(said, own)) continue
      if (!gone(rel) || granted(rel)) continue
      out.push(rel)
    }
    return out
  } catch { return [] }
}

/** After "not found or no access" on projects/ or a team project the person cannot read: they are not a member of a
 * project there (policy/refusal.ts projectNotFoundNote; scenario PRJ-01.outsider). */
export function notMemberFor(exec: Pick<TurnExec, 'rt' | 'livePrincipal'>, text: string): string | null {
  if (!text.startsWith('Access denied: not found or no access')) return null
  const rules = exec.rt.files.rules(), me = exec.livePrincipal(), fx = exec.rt.files.fx
  // the rules compare real folder names, and authorize finds a folder ignoring case on a case-insensitive disk (an
  // office Mac) but names the path as typed: decide on the real name, as authorize did
  const real = (segs: string[]) => { const w = walk(fx.root, segs, fx.caseInsensitive); return [...w.actual, ...w.missing] }
  return projectNotFoundNote(text, { sees: (segs) => atLeast(rules.access(me, real(segs)), 'read'), lists: () => rules.canList(me, real(['projects'])) })
}

/** Does the answer get the buttons under it ("save in my folder", "Suggest as skill")? Only in a person's own chat in
 * the app (web Chat.tsx canSuggest={!shared}): not a shared chat, a ✦ side chat (SideChatPanel canSuggest={false}), a
 * scheduled run, Slack or a restricted turn (a draft or a judge). */
export function answerHasButtons(exec: Pick<TurnExec, 'rt' | 'spec' | 'shared'> & { restricted?: boolean }): boolean {
  if (exec.shared || exec.restricted) return false
  const kind = exec.spec.clientKind
  if (kind && !LIVE_CLIENTS.has(kind)) return false
  try { return !sideRoomOf(exec.rt.db, exec.spec.chatId, exec.spec.userId) } catch { return true }
}

/** The audit line's words for a room card's refusal and a shared chat's read refusal: what happened (a scheduled run
 * asks nobody, a card can time out), not always "not allowed by the user" (policy/refusal.ts endOfText). */
const roomShort = (refusalText: string) => { const e = endOfText(refusalText); return e === 'failed' ? 'the check failed' : cardEndShort(e) }
const sharedShort = (refusalText: string) => { const e = endOfText(refusalText); return e === 'declined' ? 'not shared by the user' : e === 'failed' ? 'the check failed' : cardEndShort(e) }

/** The apps a person asks from and watches the answer in (session clients, shared ClientKind) */
const LIVE_CLIENTS: ReadonlySet<string> = new Set(['web', 'desktop', 'mobile'])

/** The person of this turn for tools that need a server-raised confirmation (web_fetch URLs, design tab 7). */
export function turnPerson(exec: TurnExec): TurnPerson {
  // the value picked (one of the card's own answers, never free text), or null with why there was none
  const pick = async (question: string, options: { label: string; value: string }[], extra?: ConfirmExtra): Promise<{ value: string | null; missing: CardAnswer['missing'] }> => {
    const wait = extra?.timeoutMs ? Math.min(extra.timeoutMs, exec.rt.askUserTimeoutMs()) : exec.rt.askUserTimeoutMs()
    const { value: answer, missing } = await exec.askPerson({
      kind: 'ask_user', origin: 'server', requestId: uuidv7(), question, options,
      multiple: false, allowText: false, expiresAt: new Date(Date.now() + wait).toISOString(),
      ...(extra?.details?.length ? { details: extra.details } : {}),
      ...(extra?.buttons && options.length === 3 ? { buttons: true as const } : extra?.buttons && options.length === 4 ? { buttons: true as const, row: true as const } : {}),
      ...(extra?.note ? { note: extra.note } : {}),
      ...(extra?.connection ? { connection: { id: extra.connection.id } } : {}),
    } as TurnRequest, { timeoutMs: wait })
    const v = Array.isArray(answer) && answer.length === 1 ? answer[0] : answer
    return { value: typeof v === 'string' && options.some((o) => o.value === v) ? v : null, missing }
  }
  // with `always`: the card offers "Always allow" for that kind, its first option standing for the yes (withAlways)
  const choose = async (question: string, options: { label: string; value: string }[], extra?: ConfirmExtra): Promise<string | null> => {
    if (!extra?.always || !options.length) return (await pick(question, options, extra)).value
    const v = await withAlways(exec.alwaysPlace?.(), extra.always, options, options[0]!.value, async (opts, more) => (await pick(question, opts, { ...extra, ...more })).value, 'cardAlways', extra.auto)
    return typeof v === 'string' ? v : null
  }
  const confirmWhy = async (question: string, allow: string, deny: string, extra?: ConfirmExtra): Promise<CardOutcome> => {
    // "Always allow" for this kind of card (chat/always-allow.ts): on, no card; else the card offers it
    let missing: CardAnswer['missing'] | undefined
    const ask = async (options: { label: string; value: string }[], more: { buttons?: true; note?: string }) => {
      const r = await pick(question, options, { ...extra, ...more })
      missing = r.missing
      return r.value
    }
    const options = [{ label: allow, value: 'allow' }, { label: deny, value: 'deny' }]
    const v = extra?.always ? await withAlways(exec.alwaysPlace?.(), extra.always, options, 'allow', ask, 'cardAlways', extra.auto)
      : extra?.pictures?.length ? await withPictureAlways(exec.alwaysPlace?.(), extra.pictures, options, 'allow', ask)
      : await ask(options, {})
    return v === 'allow' ? 'yes' : missing ?? 'declined'
  }
  return {
    locale: exec.spec.locale,
    timeZone: exec.shownZone,
    choose,
    async confirm(question, allow, deny, extra) {
      return (await confirmWhy(question, allow, deny, extra)) === 'yes'
    },
    confirmWhy,
    *turnUrls() { for (const s of exec.steps) for (const src of s.sources ?? []) yield src.url },
    // waitForPerson answers "no answer" at once in a scheduled run; tools say why instead of "declined". A company
    // profile draft raises no card either: its screen shows none, so only the typed address and links of its pages open
    unattended: exec.spec.clientKind === 'schedule' || exec.restricted,
    // the person's own Always for a kind of card, as alwaysHere reads it here (their own scheduled run too, Rule A; the
    // guest limit kept there): a tool that would refuse an unattended run at once reads it first
    alwaysOn: (kind) => alwaysHere(exec.alwaysPlace?.(), kind) === 'on',
    autoOn: (kind, call) => autoHere(exec.alwaysPlace?.(), kind, call, { quiet: true }) !== null,
    pictureAlwaysOn: (key) => alwaysHere(exec.alwaysPlace?.(), key) === 'on',
    // "Allow all websites" (tools/url-gate.ts ①d), the switch of this turn's own person: asked from their app with the
    // steps shown as they run (not a scheduled run, a Slack question, a draft or a turn the server started). Rooms,
    // shared chats and chats that read rooms too (the owner's call, 2026-11-11)
    allSitesHere: () => LIVE_CLIENTS.has(exec.spec.clientKind ?? '') && !exec.restricted,
    cardApprovals: () => exec.mayUseApprovals(),
    // a team file attached to a connection's send (integrations/connections/tools.ts): a file the person's own
    // message did not bring (named or attached it, or the AI wrote it new in this answer) keeps the card, in every
    // chat: a file name a teammate chose reaches the AI in a chat that read nothing too (chat/shared-actions.ts)
    // ...and any team file where other people's words are in the chat (othersWordsIn); the person's own Always allow for
    // the connection still goes without the card (docs/decisions/20261116-always-allow-final-rule-a.md)
    attachAsks: (paths) => othersWordsIn(exec) || !fromAsker(exec.rt.db, askerSpec(exec), paths),
    othersWords: () => othersWordsIn(exec),
    // (read live: a teammate's message written after the turn began counts too; a check that fails counts as yes)
    othersInChat: () => {
      if (exec.otherAuthors || readRooms(exec) || exec.othersWords) return true
      // (a people message of someone else counts too: chat/people-messages.ts)
      try { return !!exec.rt.db.query("SELECT 1 FROM messages WHERE chat_id = ? AND role = 'user' AND author_id IS NOT NULL AND author_id <> ? LIMIT 1").get(exec.spec.chatId, exec.spec.userId) || othersWrotePeople(exec.rt.db, exec.spec.chatId, exec.spec.userId) } catch { return true }
    },
    // (never while a waiting call runs again: that run reaches the card its press is checked against)
    explicitPlace: (dir, paths) => exec.askedIn ? false : paths ? explicitPlaceFor(exec, dir, paths) : explicitPlaceAsk(exec, dir),
    webAccessChanged: () => exec.rt.hub.publish(exec.spec.userId, WEB_ACCESS_CHANGED),
    // "이 사이트 항상 허용" for good (tools/url-gate.ts ①b): a turn the person asks from their app or their own scheduled
    // run, not a draft or a Slack question; a guest among the people too (one Always: docs/decisions/20261123-one-always-allow.md)
    sitesForGood: () => (LIVE_CLIENTS.has(exec.spec.clientKind ?? '') || exec.spec.clientKind === 'schedule') && !exec.restricted,
    // their "Allow all websites" holds in their own scheduled run too (Rule A), a guest among the people too
    scheduledRun: () => exec.spec.clientKind === 'schedule' && !exec.restricted,
    ...(exec.profileDraft ? { unattendedLabel: 'company profile draft answer', scope: (url: string) => draftUrlRefusal(exec.profileDraft!.scope, url), ...(exec.profileDraft.pages ? { pages: exec.profileDraft.pages } : {}) } : {}),
  }
}

/** The person as a sub-agent's call gets it: without explicitPlace (only the main AI acts on the person's explicit ask). */
function mainOnlyPlace(main: boolean, p: TurnPerson): TurnPerson {
  if (main) return p
  const rest: TurnPerson = { ...p }
  delete rest.explicitPlace
  return rest
}

/** `call`: the tool call this context is for: a room call a grant or [이번만] let through is checked again after the
 * tool's own wider-audience card (it may have waited: make_file's pictures and template) */
export function toolContext(exec: TurnExec, files: TurnFiles, call?: { tool: string; args: unknown }): TurnToolContext {
  return {
    turnId: exec.spec.turnId, chatId: exec.spec.chatId, userId: exec.spec.userId, messageId: exec.spec.assistantId, locale: exec.spec.locale,
    signal: exec.abort.signal,
    files: {
      signal: exec.abort.signal,
      // where the room card asks before each call (a shared chat that read rooms: chat/turn.ts roomCardOn), roomCardEach
      // tells a tool's own "many items" card not to ask a second time (tools/file-moves.ts)
      // (a sub-agent's call never counts as the person's explicit ask: explicitPlace is the main AI's alone)
      user: exec.livePrincipal(), turnId: exec.spec.turnId, files, person: mainOnlyPlace(files === exec.files, call && exec.roomCardOn() ? { ...turnPerson(exec), roomCardEach: true } : turnPerson(exec)),
      // files a tool copies bytes from (make_file's embedded images and template), checked before the new file is placed
      // a save a scheduled task's card covered: checked again right before the file is placed (after a conversion)
      ...(call ? { beforePlace: () => { const no = exec.scheduleCover?.recheck(callKey(call.tool, call.args)); if (no) throw new ToolError(no) } } : {}),
      // this chat's places (chat:files/, chat:work/): a produce tool's output attaches through it (files/place-output.ts)
      places: chatPlaces(exec, files),
      // a shared chat: the asker's own Google Drive and Slack behind their one notice (chat/turn.ts confirmSharedService)
      ...(exec.shared ? { sharedService: (what: 'drive' | 'slack', sources: ReadSource[]) => exec.confirmSharedService(what, sources) } : {}),
      confirmWidening: async (target, sources, binding) => {
        const no = await exec.confirmWidening(target, sources, binding, call ? { tool: call.tool, args: call.args, main: files === exec.files } : undefined)
        if (no || !call) return no
        return exec.recheckRoomCover(call.tool, call.args, { main: files === exec.files })
      },
    },
  }
}

/** A tool of the asker's own service (Slack) in a shared chat: their one notice per place first (chat/turn.ts
 * confirmSharedService); what it returns joins the answer's read record as theirs. A no fetches nothing. */
function withSharedService(exec: TurnExec, what: 'slack', t: Tool): Tool {
  return { ...t, async call(args, files) {
    const no = await exec.confirmSharedService(what, [{ type: 'user', id: exec.spec.userId, via: 'connection' }])
    if (no) return { ...text(no, true), summary: `${t.name} -> not fetched (shared chat)` }
    return t.call(args, files)
  } }
}

/** `note`: a fact for the AI after the call's result (the data date of query_data's files), or null */
function wrapRegistered(exec: TurnExec, t: TurnTool, note?: (name: string, isError: boolean, args: unknown, files: Parameters<Tool['call']>[1]) => string | null): Tool {
  return {
    name: t.name, description: t.description, inputSchema: t.inputSchema,
    ...(t.sendsTo ? { sendsTo: (args: unknown) => { try { return t.sendsTo!(args) } catch { return null } } } : {}),
    async call(args, files) {
      const r = await t.call(args, toolContext(exec, files, { tool: t.name, args }))
      // pictures the call saved (change_banner_text's sizes): shown under its step by the chat, never retyped by the AI.
      // The main AI's call only: patchToolStep is first in, first out per tool, and a sub-agent's step is not it
      if (r.stepImages?.length && !callerOf(files, exec.files).helper) {
        const shown = r.stepImages
        exec.patchToolStep(t.name, (s) => ({ images: [...(s.images ?? []).filter((x) => !shown.some((y) => y.path === x.path)), ...shown].slice(-20) }))
      }
      // a scheduled task it made (schedule_create): its step shows it with Pause and Delete (docs/decisions/20261123-do-then-undo.md)
      if (r.stepScheduled && !r.isError && !callerOf(files, exec.files).helper) {
        const scheduled = r.stepScheduled
        exec.patchToolStep(t.name, () => ({ scheduled }))
      }
      let extra: string | null = null
      try { extra = note?.(t.name, !!r.isError, args, files) ?? null } catch { extra = null }
      // a connection this call used lost its sign-in: its card goes up now and the result says what came of it
      // (chat/reconnect-card.ts); a sub-agent's call keeps its own words
      if (r.isError && r.signInLost) {
        let again: string | null = null
        try { again = await reconnectAfterFailure(exec, r.signInLost, !callerOf(files, exec.files).helper) } catch (e) { exec.rt.log.warn('raising a reconnect card failed', { err: e, turn: exec.spec.turnId }) }
        if (again) extra = extra ? `${extra}\n${again}` : again
      }
      // what it came back with goes to its step by the call's id (callTool below)
      return { content: extra ? [...r.content, { type: 'text' as const, text: extra }] : r.content, isError: r.isError, ...(r.summary ? { summary: r.summary } : {}), ...(r.stepOutcome ? { stepOutcome: r.stepOutcome } : {}) }
    },
  }
}

// ---------------- skill / find_skills ----------------
// Like Claude Code's Skill tool, for every engine and sub-agent (docs/DECISIONS.md "Skills: the whole list, the skill
// tool"): the instructions list every skill by name (chat/skill-list.ts) and the AI loads the one it needs. Each call
// walks the skills of the person as they are now (team skills they can read, their own personal skills), so a skill in
// a folder they cannot read is never named, found or loaded. A loaded skill counts like a read of its file: usage
// (team skills only), the chat's read scope and outside content.
const clipName = (s: string, n = 120) => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t }

/** `scripts`: whether the turn offers box_shell (a loaded skill then says its scripts run there) */
function skillTools(exec: TurnExec, scripts: () => boolean): Tool[] {
  const { rt, spec } = exec
  const person = (): Principal | null => { try { return exec.livePrincipal() } catch { return null } }
  return [
    {
      name: 'skill', description: B_TOOL_DESCRIPTIONS.skill, inputSchema: schema(SkillInput),
      async call(args) {
        const a = SkillInput.safeParse(args)
        if (!a.success) return text(zodText(a.error), true)
        const user = person()
        if (!user) return { ...text('Access denied: this account is disabled.', true), summary: 'skill -> denied: account disabled' }
        const skills = listSkills(rt.files, user, exec.skillScope(false))
        // in a room the names it offers back are only of skills everyone there may read (they may reach the room), and
        // the answer is as if the others did not exist; a skill named exactly that only the person may read still loads
        // (its folder then joins the read scope), but never one of several of the same name. A shared chat picks each
        // name's winner among what everyone who sees it may use (docs/DECISIONS.md "Project skills")
        const shown = exec.shared && exec.roomReadable ? listSkills(rt.files, user, exec.skillScope(true)) : exec.roomReadable ? skills.filter((s) => exec.roomReadable!(s.path)) : skills
        let hit = resolveSkill(shown, a.data.name)
        if (!hit && exec.roomReadable) { const any = resolveSkill(skills, a.data.name); if (any && !('ambiguous' in any)) hit = any }
        if (hit && 'ambiguous' in hit) {
          return { ...text(`Several skills this user can use are called "${neutralizeTags(clipName(a.data.name))}": ${hit.ambiguous.map((s) => s.path).join(', ')}. Call skill again with the path of the one you mean.`, true), summary: `skill -> ambiguous (${hit.ambiguous.length})` }
        }
        // a shared project chat: a skill some of its people cannot read is loaded only after the person's yes
        if (hit && exec.shared) {
          const no = await exec.confirmSharedRead('skill', { path: skillFolder(hit.skill.path) })
          if (no) return { ...text(no, true), summary: 'skill -> not read: not shared by the user (shared chat)' }
        }
        // read again through the file checks (the same answer for a missing file and one the person cannot read)
        const skill = hit ? readSkill(rt.files, user, hit.skill.path, { project: exec.skillProject }) : null
        if (!skill) {
          const near = matchSkills(shown, a.data.name, { limit: 5 }).map((m) => `"${neutralizeTags(clipName(m.skill.name, 64))}"`)
          // a skill file of that name the person can read that does not load (a broken header, a name the rule refuses):
          // say so, so the AI never answers "you have no access" for it (AI scenario check SKL-11). Only the person's own
          // chat: a room or a shared chat hears nothing about files only they may read
          const broken = hit || near.length || exec.roomReadable || exec.shared ? null : skillIssues(rt.files, user).find((i) => i.problem !== 'too_many' && i.problem !== 'too_many_rules' && i.problem !== 'inputs' && sameSkillName(skillAlias(i.path), a.data.name))
          if (broken) {
            return {
              ...text(`The skill file ${broken.path} is there, but it does not load, so it is not in the skill list (problem: ${broken.problem}; the Skills page shows it with the fix). This is not about access: tell the user plainly that this skill's file needs a fix and that ${isPersonalSkill(broken.path) ? 'they can fix it themselves (it is their own skill) on the Skills page' : 'someone who manages skills can fix it on the Skills page'}. You may read the file and follow it for this request if the user wants; it is still a ${isPersonalSkill(broken.path) ? 'personal' : isGroupSkill(broken.path) ? 'group' : isProjectSkill(broken.path) ? 'project' : 'team'} skill's text, and it grants nothing.`, true),
              summary: 'skill -> does not load',
            }
          }
          return {
            ...text(`No skill called "${neutralizeTags(clipName(a.data.name))}" that this user can use.${near.length ? ` Similar: ${near.join(', ')}.` : ''} Use a name from the skill list in your instructions, or look with find_skills.`, true),
            summary: 'skill -> not found',
          }
        }
        exec.noteTaint('read', { file_path: skill.path })
        // a skill someone else may have written is other people's words (chat/turn.ts markOthersWords)
        if (!ownPersonalSkill(skill.path, spec.userId)) exec.markOthersWords()
        // the person's own personal skill: what an AI turn that wrote it had seen comes with it (chat/turn.ts noteOwnSkill)
        exec.noteOwnSkill(skill.path)
        // like a "/name" skill: its folder joins the chat's read scope (what is saved from it asks before going wider)
        addSources(rt.db, spec.chatId, [sourceOf(rt.db, rt.files.rules(), skillFolder(skill.path))])
        // reporting is auxiliary (admin/skill-usage.ts: team and group skills, never a personal one); a loaded skill is a
        // run (the onboarding goal counts it), unlike a plain read of the file
        try { recordSkillUse(rt.db, { turnId: spec.turnId, userId: spec.userId, skill, source: 'tool' }) } catch { rt.log.warn('skill usage recording failed', { turn: spec.turnId }) }
        // a team skill the person may not change: what to offer if they ask to change it (scenario SKL-02.member: the AI
        // loaded it, never tried the edit, and pasted the whole changed skill for the person to copy)
        const ro = readOnlySkillLine(skill.path, !atLeast(rt.files.rules().access(user, skill.path.split('/')), 'write'), spec.locale)
        return { ...text(skillBlock(skill, '', 'loaded', { ...SKILL_TOOL_LIMIT[exec.engineRunning ?? 'claude-code'], scripts: scripts() }) + (ro ? `\n${ro}` : '')), summary: `skill -> ${isPersonalSkill(skill.path) ? 'a personal skill' : skill.path}` }
      },
    },
    {
      name: 'find_skills', description: B_TOOL_DESCRIPTIONS.find_skills, inputSchema: schema(FindSkillsInput),
      async call(args) {
        const a = FindSkillsInput.safeParse(args)
        if (!a.success) return text(zodText(a.error), true)
        const user = person()
        if (!user) return { ...text('Access denied: this account is disabled.', true), summary: 'find_skills -> denied: account disabled' }
        // in a room only the skills everyone there may read (their names and descriptions may reach the room)
        const skills = (exec.shared && exec.roomReadable ? listSkills(rt.files, user, exec.skillScope(true)) : listSkills(rt.files, user, exec.skillScope(false))).filter((s) => !exec.roomReadable || exec.roomReadable(s.path))
        // an owner or admin also finds the skills of groups they are not in, apart from the ones they use: to move or edit
        // them, never to follow them (the skill tool refuses them)
        const managedLines = (u: Principal, query: string, fmt: (s: Skill) => string): string[] => {
          if (exec.shared || exec.roomReadable) return []
          const others = matchSkills(otherGroupSkills(rt.files, u), query, {}).map((h) => h.skill)
          return others.length ? ['Skills of groups this user is not in (they manage them as an owner or admin; these do not run for them, so do not follow them; move one with move_skill or change its files with the file tools):', ...others.map(fmt)] : []
        }
        const scores = usageScores(rt.db, spec.userId, skills.map((s) => s.path))
        const hits = matchSkills(skills, a.data.query, { scores })
        const q = neutralizeTags(clipName(a.data.query, 80))
        const line = (s: Skill) => `- ${neutralizeTags(clipName(s.name, 64))}${skillTitleText(s, neutralizeTags)}${skillTag(s, neutralizeTags)}${s.description.trim() ? ': ' + neutralizeTags(shortDescription(s.description, 300)) : ''} (${s.path})`
        const searched = `${skills.length} skill${skills.length === 1 ? '' : 's'} searched`
        if (!hits.length) {
          if (!skills.length) return { ...text([`No skill this user can use matches "${q}" (${searched}).`, ...managedLines(user, a.data.query, line)].join('\n')), summary: 'find_skills -> 0 found' }
          // no word in common (Korean words against English descriptions, other words for the same thing): the skills
          // the person uses most, so the AI can still judge from their descriptions, instead of nothing
          const top = frequentSkills(skills, scores)
          const head = top.used
            ? `No skill matches "${q}" by its words (${searched}). These are the skills this user uses most; their descriptions may be in another language than the request. Load one with skill if it fits; otherwise try other words or go on without a skill:`
            : `No skill matches "${q}" by its words (${searched}). These are skills this user can use; their descriptions may be in another language than the request. Load one with skill if it fits; otherwise try other words or go on without a skill:`
          return { ...text([head, ...top.skills.map(line), ...managedLines(user, a.data.query, line)].join('\n')), summary: `find_skills -> 0 found, ${top.skills.length} frequent` }
        }
        const lines = hits.map(({ skill: s }) => line(s))
        return { ...text([`${hits.length} skill${hits.length === 1 ? '' : 's'} matching "${q}", best first. Load the one that fits with skill (its name) before you follow it:`, ...lines, ...managedLines(user, a.data.query, line)].join('\n')), summary: `find_skills -> ${hits.length} found` }
      },
    },
    moveSkillTool(exec),
    skillFilesTool(exec),
  ]
}

// ---------------- move_skill ----------------
/** A group's or project's skill that holds code (files that are not Markdown), copied or moved into the team's or the
 * person's own skills: the card says who wrote that code and that it can run with the access of whoever uses it there
 * (QA TC-4932: a group or project skill's scripts never run where they are; a team or own skill's do). '' otherwise. */
export function copyCodeLine(plan: Pick<MovePlan, 'from' | 'to' | 'files'>, L: Locale): string {
  if (plan.to.level !== 'team' && plan.to.level !== 'personal') return ''
  const n = plan.files.filter((f) => !/\.md$/i.test(f.path)).length
  if (!n) return ''
  if (plan.from.level === 'group') return skillText('copyCodeGroup', L, { group: plan.from.group.name, n: String(n) })
  if (plan.from.level === 'project') return skillText('copyCodeProject', L, { project: plan.from.project.name, n: String(n) })
  return ''
}

/** the start of SKILL.md a move card shows (the rest opens from its file list) */
const MOVE_CARD_TEXT = 12_000

// ---------------- move_skill ----------------
// One skill to another level (skills/move.ts, docs/DECISIONS.md "Project skills"), as the Skills page's 옮기기 moves it,
// or a copy of it (`keep`, with `name` for a new name) when the person asks for one: the same checks, then the person's
// yes on the server's card, which the AI cannot write. The card says who newly gets the skill, who stops getting it and
// who newly may change it (by name only to the owner, admins and a project's creator for its side: seesWho; counts for
// everyone else), lists every file and always shows SKILL.md (in full when anyone new gets it or it would be followed
// ahead of where it is now). Its yes is bound to every file's hash, the name and who gets it and may change it
// (`token`), checked again as it moves or is copied. Every refusal tells the AI why and what to do.
// Not offered in rooms or shared chats (rooms/ai-tools.ts); refused in a scheduled run (nobody to ask).
function moveSkillTool(exec: TurnExec): Tool {
  const { rt, spec } = exec
  const ctx = rt.ctx
  const bad = (t: string, summary: string) => ({ ...text(t, true), summary: `move_skill -> ${summary}` })
  const toPage = 'They can also move it with the Move item in the skill\'s menu on the Skills page (shown in their screen language).'
  const list = (xs: string[], max = 10) => (xs.length ? xs.slice(0, max).map((x) => `"${neutralizeTags(clipName(x, 60))}"`).join(', ') + (xs.length > max ? ` and ${xs.length - max} more` : '') : 'none')
  return {
    name: 'move_skill', description: B_TOOL_DESCRIPTIONS.move_skill, inputSchema: schema(MoveSkillInput),
    async call(args) {
      const a = MoveSkillInput.safeParse(args)
      if (!a.success) return text(zodText(a.error), true)
      const copy = a.data.keep === true
      const verb = copy ? 'copied' : 'moved'
      if (a.data.name !== undefined && !copy) return bad('Not moved: name is only for a copy (keep: true). A moved skill keeps its name; to rename one, edit its SKILL.md and folder (the user confirms on a card).', 'refused: name without keep')
      if (spec.clientKind === 'schedule' && alwaysHere(exec.alwaysPlace?.(), 'skill_files') !== 'on') return bad(`Not ${verb}: a scheduled run has nobody to confirm the card. Tell the user to ${copy ? 'ask for the copy' : 'move the skill'} in a chat${copy ? '' : ' or with the Move item in the skill\'s menu on the Skills page (shown in their screen language)'}.`, 'refused: scheduled run')
      if (exec.shared || exec.restricted || exec.templateRun) return bad(`Not ${verb}: a skill is moved or copied only from the user's own chat, where they answer the card (not from a shared chat or a run limited to one task). Tell the user to ask in one of their own chats.${copy ? '' : ' ' + toPage}`, 'refused: not here')
      let user: Principal
      try { user = exec.livePrincipal() } catch { return bad('Access denied: this account is disabled.', 'denied: account disabled') }
      const L = spec.locale
      // the skill: by its name in this chat's list, else by its path (a project's skill from another project too)
      const skills = listSkills(rt.files, user, exec.skillScope(false))
      // the owner and admins also name a skill of a group they are not in (to move it back or elsewhere), after their own
      const hit = resolveSkill(skills, a.data.skill) ?? resolveSkill(otherGroupSkills(rt.files, user), a.data.skill)
      if (hit && 'ambiguous' in hit) return bad(`Several skills this user can use are called "${neutralizeTags(clipName(a.data.skill))}": ${hit.ambiguous.map((s) => s.path).join(', ')}. Call move_skill again with the path of the one you mean.`, `ambiguous (${hit.ambiguous.length})`)
      const have = hit ? skillAt(ctx, user, hit.skill.path) : skillAt(ctx, user, a.data.skill.trim().replace(/^\/+/, ''))
      // an owner or admin whose sign-in has not stepped up names a skill of a group they are not in: the step-up, not
      // "no such skill" (chat/step-up.ts)
      if (!have && stepUpWouldAllow(user, (q) => {
        const h2 = resolveSkill(skills, a.data.skill) ?? resolveSkill(otherGroupSkills(rt.files, q), a.data.skill)
        return !!(h2 ? 'ambiguous' in h2 || skillAt(ctx, q, h2.skill.path) : skillAt(ctx, q, a.data.skill.trim().replace(/^\/+/, '')))
      })) return bad(STEP_UP_TOOL_TEXT, `refused: ${STEP_UP_REASON}`)
      if (!have) return bad(`No skill called "${neutralizeTags(clipName(a.data.skill))}" that this user can use. Use a name from the skill list in your instructions, or find it with find_skills.`, 'not found')
      // the target level
      const levels = levelsOf(ctx, user)
      const groups = levels.flatMap((l) => (l.level === 'group' ? [l.group.name] : []))
      const projects = levels.flatMap((l) => (l.level === 'project' ? [l.project.name] : []))
      let to: Level | undefined
      const fold = (x: string) => foldKey(x.trim().replace(/^\/+|\/+$/g, ''))
      if (a.data.to === 'team' || a.data.to === 'personal') to = levels.find((l) => l.level === a.data.to)
      else if (a.data.to === 'group') {
        if (!a.data.group) return bad(`Name the group (group) to ${copy ? 'copy' : 'move'} the skill to. ${isStaff(user) ? 'Groups' : "The user's groups"}: ${list(groups)}.`, 'no group named')
        to = levels.find((l) => l.level === 'group' && fold(l.group.name) === fold(a.data.group!))
        if (!to && stepUpWouldAllow(user, (q) => levelsOf(ctx, q).some((l) => l.level === 'group' && fold(l.group.name) === fold(a.data.group!)))) return bad(STEP_UP_TOOL_TEXT, `refused: ${STEP_UP_REASON}`)
        if (!to) return bad(`Not ${verb}: "${neutralizeTags(clipName(a.data.group, 60))}" is not ${isStaff(user) ? 'a group of this team' : "one of the user's groups, and a skill goes only into a group the user is in (its members use it)"}. ${isStaff(user) ? 'Groups' : "The user's groups"}: ${list(groups)}. Ask the user which one they mean${isStaff(user) ? '.' : '; an admin can add them to another group in Admin › Groups.'}`, 'group not found')
      } else {
        const want = a.data.project ?? exec.skillProject?.name
        if (!want) return bad(`This chat has no project: name the project (project) to ${copy ? 'copy' : 'move'} the skill to. Projects the user sees: ${list(projects)}.`, 'no project named')
        to = levels.find((l) => l.level === 'project' && (fold(l.project.name) === fold(want) || fold(l.folder) === fold(want)))
        if (!to) {
          // a folder that is not a project (yet), a project without skills of its own, or nothing the person sees
          const row = rt.db.query('SELECT id, folder_path FROM projects WHERE trashed_with IS NULL').all() as { id: string; folder_path: string }[]
          const named = row.find((r) => fold(r.folder_path) === fold(want))
          if (named) return bad(`Not ${verb}: ${skillText('moveNoLevel', 'en')} Tell the user; a team project made with Projects › New project lives in projects/<name>/ and can have skills.`, 'project has no skills level')
          let folder = false
          try { folder = !!authorize(rt.files.fx, rt.files.rules(), user, want.trim(), 'list').st?.isDirectory() } catch { folder = false }
          if (folder) return bad(`'${neutralizeTags(clipName(want, 120))}' is not a project yet, so it has no project skills. Tell the user: ${skillText('moveNotProject', L, { folder: neutralizeTags(clipName(want, 120)) })} (Projects › New project, on that folder). Then ask again. Never leave a README or an empty skills folder there as a stand-in.`, 'refused: not a project')
          return bad(`Not ${verb}: no project called "${neutralizeTags(clipName(want, 80))}" that the user sees. Projects they see: ${list(projects)}. Ask the user which one they mean.`, 'project not found')
        }
      }
      if (!to) return bad(`Not ${verb}: that level cannot be used.`, 'no level')
      const said = (e: unknown, other: string) => (e instanceof HttpError && e.message ? e.message : other).replace(/\.+$/, '')
      let plan: MovePlan
      try { plan = planMove(ctx, user, have, to, L, { copy, name: a.data.name }) } catch (e) {
        if (e instanceof HttpError && e.extra.params?.reason === 'skill_too_large') return bad(`Not ${verb}: the skill folder is too large here (more than ${MOVE_MAX_FILES} files or ${MOVE_MAX_BYTES / 1024 / 1024} MB). Tell the user to ${copy ? 'copy' : 'move'} it in Drive.`, 'refused: too large')
        return bad(`Not ${verb}: ${said(e, 'the skill\'s files could not be read')}. Tell the user what is in the way.`, 'refused: files')
      }
      const en = (l: Level) => neutralizeTags(levelLabel(l, 'en'))
      // people for the AI, by the card's rule: names (up to 20) where the user may see who is at that level, else a count
      const who = (ids: readonly string[], at: Level) => {
        if (!seesWho(ctx, user, at)) return `${ids.length} ${ids.length === 1 ? 'person' : 'people'} (names are shown only to the owner, admins and a project's creator, so do not guess who)`
        const p = peopleNames(ctx, ids, 'en', 20)
        return [...p.names.map((n) => neutralizeTags(n)), ...(p.more ? [`${p.more} more`] : [])].join(', ')
      }
      const people = (p: MovePlan) => [
        changeLine(p, 'en'),
        p.gained ? `Newly get it: ${who(p.gainedIds, p.to)}.` : '',
        p.lost ? `Lose it: ${who(p.lostIds, p.from)}.` : '',
        p.editorsGained ? `Newly may change it: ${who(p.editorsGainedIds, p.to)}.` : '',
        p.shadows ? `A project skill of the same name in ${neutralizeTags(p.shadows)} is hidden for the people who get this one (one name runs personal > group > team > project).` : '',
      ].filter(Boolean).join(' ')
      // (a team's or group's skill an owner or admin may move only from a stepped-up sign-in: the step-up, not "only the
      // owner, admins and skill managers")
      const blockedKey = plan.blocked?.key
      if (blockedKey && stepUpWouldAllow(user, (q) => { const p2 = planMove(ctx, q, have, to!, L, { copy, name: a.data.name }); return p2.blocked?.key !== blockedKey })) return bad(STEP_UP_TOOL_TEXT, `refused: ${STEP_UP_REASON}`)
      if (plan.blocked) {
        // why, and what to do about it (who may write there, when it is the user's rights)
        let help = ''
        const k = plan.blocked.key
        if (k === 'moveNoWrite') {
          const fromSide = !copy && rt.files.rules().access(user, plan.source.split('/')) !== 'write'
          const ids = fromSide ? plan.fromEditorIds : plan.editorIds
          help = ` ${ids.length ? `Who can write there: ${who(ids, fromSide ? plan.from : plan.to)}.` : 'Nobody but an admin can write there.'} Tell the user: someone who can write there or an admin can do it, or an admin can give the user write access to that folder (Admin › Folder permissions).`
        } else if (k === 'moveTaken') help = ' Tell the user which skill has that name there; they decide which of the two to rename or remove first' + (copy ? ', or give the copy another name (name).' : '.')
        else if (k === 'moveHidden') help = ' In a project a wider skill of the same name always wins. Tell the user to rename this skill first if they want it in the project.'
        else if (k === 'copyHidden') help = ' Tell the user this plainly, then suggest a name for the copy and call move_skill again with keep and that name once they agree, or move the skill instead (move_skill without keep).'
        else if (k === 'copyRuled') help = ` It is ${neutralizeTags(plan.source)}. Tell the user; an admin can see that folder's permissions in Admin › Folder permissions.`
        else if (k === 'moveNotFolder') help = ` It is ${neutralizeTags(plan.skill.path)}. Tell the user.`
        else if (k === 'folderName') help = ' Call move_skill again with a name like "estimate-docs-quotation".'
        return bad(`Not ${verb}: ${neutralizeTags(skillText(k, 'en', plan.blocked.vars))}${help}`, `refused: ${k}`)
      }
      const from = levelLabel(plan.from, L), dest = levelLabel(plan.to, L)
      // SKILL.md is always on the card, from the bytes the token binds; in full when anyone new gets it or it would be
      // followed ahead of where it is now (out of a project's chats, into a group or the user's own)
      const full = plan.gained > 0 || raisesTrust(plan)
      const why = plan.gained > 0 ? skillText('moveGained', L) : plan.from.level === 'project' && plan.to.level !== 'project' ? skillText('moveLeavesProject', L, { project: plan.from.project.name }) : raisesTrust(plan) ? skillText('moveTrust', L, { to: dest }) : ''
      const head = copy
        ? plan.name !== plan.skill.name ? skillText('copyConfirmNamed', L, { name: plan.skill.name, as: plan.name, from, to: dest }) : skillText('copyConfirm', L, { name: plan.skill.name, from, to: dest })
        : skillText('moveConfirm', L, { name: plan.skill.name, from, to: dest })
      const question = [
        `${head}\n${changeLine(plan, L)}\n${editorsLine(plan, L)}`,
        plan.shadows ? skillText('moveShadows', L, { name: plan.name, where: plan.shadows }) : '',
        why,
        copyCodeLine(plan, L),
      ].filter(Boolean).join('\n\n')
      // names only where the person may see who is there; the counts are in the line above
      const card = (ids: readonly string[]) => peopleText(peopleNames(ctx, ids, L, 5), L)
      const fields = [
        plan.gained && seesWho(ctx, user, plan.to) ? { name: skillText('moveWhoGains', L), value: card(plan.gainedIds) } : null,
        plan.lost && seesWho(ctx, user, plan.from) ? { name: skillText('moveWhoLoses', L), value: card(plan.lostIds) } : null,
        plan.editorsGained && seesWho(ctx, user, plan.to) ? { name: skillText('moveWhoEdits', L), value: card(plan.editorsGainedIds) } : null,
      ].filter((x): x is { name: string; value: string } => !!x)
      const size = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)
      const cut = plan.text.length > MOVE_TEXT_MAX
      const details: ConfirmDetail[] = [
        ...(fields.length ? [{ label: skillText('moveWho', L), text: '', fields }] : []),
        // its start only (the card never carries a skill's whole text: owner 2026-11-23 "무거운것도 문제야"); every file opens
        // on request from the list below
        { label: `${skillText('moveText', L, { file: plan.entry.split('/').pop()! })}${cut || plan.text.length > MOVE_CARD_TEXT ? ' ' + skillText('moveTextCut', L) : ''}`, text: plan.text.slice(0, Math.min(MOVE_TEXT_MAX, MOVE_CARD_TEXT)), ...(full ? {} : { collapsedAt: 600 }) },
        // where each file lands (a renamed copy: under its new name)
        { label: skillText(copy ? 'copyFiles' : 'moveFiles', L), text: plan.files.map((f) => `${plan.target}${f.path.slice(plan.source.length)} (${size(f.size)})`).join('\n'), noSize: true, open: plan.files.slice(0, 500).map((f) => ({ path: f.path, size: f.size, sha: f.sha })) },
      ]
      const base = plan.source.split('/').pop()!
      const narrowHint = !copy && plan.from.level === 'team' && plan.to.level !== 'personal' ? skillText('moveNarrowHint', L, { name: base }).slice(0, 300) : null
      // "Always allow" for skill moves and copies (chat/always-allow.ts)
      const answer = await withAlways(exec.alwaysPlace?.(), 'skill_files',
        copy ? [{ label: skillText('copyYes', L), value: 'copy' }, { label: skillText('copyNo', L), value: 'skip' }] : [{ label: skillText('moveYes', L), value: 'move' }, { label: skillText('moveNo', L), value: 'skip' }],
        copy ? 'copy' : 'move', (options, more) => exec.waitForPerson({
          kind: 'ask_user', origin: 'server', requestId: uuidv7(), question, multiple: false, allowText: false,
          options, details, ...more,
          // in plain words first (the skill, what it does, who follows it), the rest behind "자세히"; several of one answer
          // to the same place are one card (AskUserRequest.batch, skills/lean-card.ts)
          batch: skillBatch({ tool: 'move_skill', to: plan.to, copy, name: plan.name, text: plan.text, followers: plan.afterPeople,
            warn: [plan.lost ? changeLine(plan, L) : '', plan.editorsGained ? editorsLine(plan, L) : '', plan.shadows ? skillText('moveShadows', L, { name: plan.name, where: plan.shadows }) : '', copyCodeLine(plan, L)] }, L),
          ...(narrowHint ? { note: more.note ? `${narrowHint}\n${more.note}`.slice(0, 300) : narrowHint } : {}),
          expiresAt: new Date(Date.now() + rt.askUserTimeoutMs()).toISOString(),
        } as TurnRequest, { timeoutMs: rt.askUserTimeoutMs() }),
        // auto mode (plan section 4, `skill.move` / `skill.copy` auto-if): the person's own skills only, from and to their
        // personal level, where nobody gains, loses or may newly change it (any other level asks: floor 8)
        'cardAlways', { floorFree: plan.from.level === 'personal' && plan.to.level === 'personal' && !plan.lost && !plan.gained && !plan.editorsGained })
      const yesValue = copy ? 'copy' : 'move'
      const yes = answer === yesValue || (Array.isArray(answer) && answer.length === 1 && answer[0] === yesValue)
      if (!yes) {
        auditLog(rt.db, { actor: spec.userId, action: 'skills.move_refused', target: plan.skill.path.startsWith('users/') ? plan.entry : plan.skill.path, detail: { name: plan.skill.name, to: levelRef(plan.to), copy, turnId: spec.turnId, answer: answer === null || answer === undefined ? (exec.callNow?.deferred ? 'deferred' : 'none') : 'declined' } })
        return bad(`The user did not allow ${copy ? 'copying' : 'moving'} the skill "${neutralizeTags(plan.skill.name)}" from ${en(plan.from)} to ${en(plan.to)}, so nothing was ${verb}. The card said: ${people(plan)} Do not do it another way unless the user asks again, and never leave a README or an empty skills folder as a stand-in.`, 'not allowed by the user')
      }
      try {
        // checked again as it moves or is copied (the files, the name, the target, the rights, who gets it); its answer is
        // for the AI: in English
        const done = copy
          ? runCopy(ctx, user.id, plan.skill.path, levelRef(plan.to), plan.token, 'en', { name: a.data.name, turnId: spec.turnId, tool: 'move_skill' })
          : runMove(ctx, user.id, plan.skill.path, levelRef(plan.to), plan.token, 'en', { turnId: spec.turnId, tool: 'move_skill' })
        const what = copy ? `Copied the skill "${neutralizeTags(done.skill.name)}"${done.name !== done.skill.name ? ` as "${neutralizeTags(done.name)}"` : ''} from ${en(done.from)} to ${en(done.to)} (${done.toPeople} people): ${done.entry}. The original stays.` : `Moved the skill "${neutralizeTags(done.skill.name)}" from ${en(done.from)} (${done.fromPeople} people) to ${en(done.to)} (${done.toPeople} people): ${done.entry}.`
        return { ...text(`${what}${done.to.level === 'project' ? ' The AI follows it there only in that project\'s chats.' : ''} ${people(done)}`), summary: `move_skill -> ${verb} to ${done.to.level}` }
      } catch (e) {
        if (e instanceof HttpError && e.extra.params?.reason === 'skill_move_changed') return bad(`Not ${verb}: since the card was shown, ${changedSince(plan)}. Tell the user what changed; if they still want it, call move_skill again so they see a new card.`, 'refused: changed after the card')
        return bad(`Not ${verb}: ${said(e, 'it failed')}. Tell the user what is in the way.`, 'failed')
      }

      /** What differs from the card the person answered: files, who would get it, who could change it. */
      function changedSince(old: MovePlan): string {
        const now = skillAt(ctx, user, old.skill.path)
        if (!now) return 'the skill is no longer there'
        const lv = levelFor(ctx, user, levelRef(old.to))
        if (!lv) return `the user can no longer put skills at ${en(old.to)}`
        let p: MovePlan
        try { p = planMove(ctx, user, now, lv, 'en', { copy: old.copy, name: old.copy ? old.name : undefined }) } catch { return 'the skill\'s files changed' }
        const parts: string[] = []
        const fa = new Map(old.files.map((f) => [f.path, f.sha])), fb = new Map(p.files.map((f) => [f.path, f.sha]))
        const files = [...new Set([...fa.keys(), ...fb.keys()])].filter((k) => fa.get(k) !== fb.get(k))
        if (files.length) parts.push(`${files.length === 1 ? 'a file changed' : 'files changed'}: ${files.slice(0, 10).map((f) => neutralizeTags(f)).join(', ')}${files.length > 10 ? ` and ${files.length - 10} more` : ''}`)
        const added = (x: string[], y: string[]) => y.filter((id) => !x.includes(id))
        const reach = added(old.readerIds, p.readerIds), leave = added(p.readerIds, old.readerIds)
        const edit = added(old.editorIds, p.editorIds), stop = added(p.editorIds, old.editorIds)
        if (reach.length) parts.push(`it would now also reach ${who(reach, old.to)}`)
        if (leave.length) parts.push(`it would no longer reach ${who(leave, old.to)}`)
        if (edit.length) parts.push(`${who(edit, old.to)} could now also change it there`)
        if (stop.length) parts.push(`${who(stop, old.to)} could no longer change it there`)
        return parts.join('; ') || 'what the card showed changed'
      }
    },
  }
}

// ---------------- remember / forget / ask_user / connect_service / set_title ----------------

function bTools(exec: TurnExec): Tool[] {
  const { rt, spec } = exec
  const L = spec.locale
  const tools: Tool[] = [
    {
      name: 'remember', description: B_TOOL_DESCRIPTIONS.remember, inputSchema: schema(RememberInput),
      // the step's first words, before the call runs: a secret's value never shows, not even while it runs (L1). A
      // shared chat: no words at all (everyone there sees the step as it runs; the words may rewrite a private memory):
      // only the result's step shows them, for a memory kept in this very chat (20261222-shared-chat-own-memories)
      label(args, locale) {
        if (exec.shared) return tr('remembering', locale)
        const t = typeof (args as { text?: unknown } | null)?.text === 'string' ? (args as { text: string }).text : ''
        return secretIn(t) ? tr('notRememberedSecret', locale) : tr('remembered', locale, { text: exec.redact(t.replace(/\s+/g, ' ').trim()).slice(0, 120) })
      },
      async call(args) {
        const a = RememberInput.safeParse(args)
        if (!a.success) return text(zodText(a.error), true)
        const clean = cleanMemoryText(a.data.text)
        if (!clean.ok) return clean.problem === 'empty' ? text('Invalid input: text is empty', true) : text(`Too long (${clean.length} characters). Keep a memory under ${MEMORY_ITEM_MAX} characters.`, true)
        // the person's stored connection keys are hidden before anything is kept, as in the answer and the steps
        // (redact.ts; QA TC-2981)
        const value = exec.redact(clean.text)
        // the step's final words: patched onto it once (patchToolStep)
        const settle = (p: Partial<StoredStep>) => exec.patchToolStep('remember', () => p)
        /** not kept, quietly: the step says so, the AI is told why (never a card: docs/decisions/20261122-auto-memory.md) */
        const skip = (why: string, summary: string, label?: string) => {
          // (a shared chat: no words, they may be a private memory's)
          settle({ label: (label ?? (exec.shared ? tr('notRememberedQuiet', L) : tr('notRemembered', L, { text: value }))).slice(0, 500) })
          return { ...text(JSON.stringify({ kept: false, note: why })), summary: `remember -> not kept: ${summary}` }
        }
        // a secret is never kept, whoever asked: memories are plain text in every private chat's instructions. Its step
        // never shows the value (review of #332, L1)
        if (value !== clean.text || secretIn(value)) return skip('It holds a password, key, token, card number or code. Memories are plain text, so secrets are never kept. Tell the user in one sentence; keys belong in Settings › Connections.', 'secret', tr('notRememberedSecret', L))
        // the person's switch, read now (not when the prompt was built), and the place of this turn
        const switchOn = autoMemoryOn(rt.db, spec.userId)
        // the switch off: kept only when the person's own message of this turn asks for it in so many words; the
        // model's `asked` never stands in for them (QA TC-7737). Nothing asks: the call is skipped quietly
        if (!switchOn && !asksToRemember(withoutQuoteLines(typedTextOf(rt.db, askerMessageId(exec)))))
          return skip('Not kept: the user turned automatic memory off, so memories are kept only when they ask in their own words. Do not call remember unless they do; they can say "remember this" or add it in Settings › Memory. Do not mention this unless they ask about memory.', 'auto memory off, not asked')
        // a page search_browser_history found in this answer, kept because the person's own message asks for it
        // ("remember this page"): its title and address came from the history, so it is never an automatic save; kept
        // with its step's 되돌리기 (docs/decisions/20261129-browser-history-search.md, the card dropped by
        // 20261201-undo-not-cards.md); a private chat only
        const pageCard = !exec.shared && exec.historyPages.size > 0 && pageFromHistory(value, [...exec.historyPages], typedTextOf(rt.db, askerMessageId(exec)))
        const auto = switchOn && exec.autoMemoryPlace && !pageCard
        // a shared or project chat (docs/decisions/20261125-auto-memory-shared-chats.md): the memory is the asker's own.
        // All of the asker's memories are seen and changed here, as in their own chat, but a step (which everyone in the
        // chat reads) shows a memory's words only when it was kept in this very chat (its words are in the transcript):
        // any other one's change or "already kept" has no words and no undo (docs/decisions/20261222-shared-chat-own-memories.md)
        const sharedChat = exec.shared ? spec.chatId : null
        const everything = rt.db.query('SELECT id, text, source, shared_chat_id FROM memories WHERE user_id = ?').all(spec.userId) as { id: string; text: string; source: string; shared_chat_id: string | null }[]
        const hidden = (m: { shared_chat_id: string | null }) => sharedChat !== null && m.shared_chat_id !== sharedChat
        const keptAlready = (m: { id: string; shared_chat_id: string | null }) => {
          settle({ label: (hidden(m) ? tr('alreadyKept', L) : tr('remembered', L, { text: value })).slice(0, 500), detail: `memory:${m.id}` })
          return { ...text(JSON.stringify({ id: m.id, kept: true, note: 'Already kept; nothing changed.' })), summary: `remember -> already kept ${m.id}` }
        }
        // which memory this one changes: the one named, or one that says nearly the same (the newer words win: what
        // the person says now counts); an exact one is already kept
        let target: (typeof everything)[number] | null = null
        if (a.data.replaces) {
          target = everything.find((m) => m.id === a.data.replaces) ?? null
          if (!target) return text(`No memory with id ${a.data.replaces}. Leave out replaces to keep a new one.`, true)
        } else {
          const near = nearDuplicate(value, everything)
          const same = near?.exact ? everything.find((m) => m.id === near.id) : undefined
          if (same) return keptAlready(same)
          if (near) target = everything.find((m) => m.id === near.id) ?? null
          // a near copy of a memory kept outside this shared chat that the silent save would not rewrite (the person's
          // own words): "already kept", with no words, never a new memory whose words are nearly the private one's
          if (target && hidden(target) && auto && target.source === 'user') return keptAlready(target)
        }
        // a save made from a memory kept outside this shared chat (its words may be that memory's): its step has no words
        const quiet = !!target && hidden(target)
        // a change without a card never rewrites what the person wrote themselves: a new memory instead (review of
        // #332, M2; the newer one comes first among the AI's)
        if (auto && target?.source === 'user') target = null
        if (target && fold(target.text) === fold(value)) return keptAlready(target)
        // (a model may send asked as the text "true")
        const asked = a.data.asked === true || a.data.asked === 'true'
        const source: 'auto' | 'ai' = auto && !asked ? 'auto' : 'ai'
        // where the words came from is never checked (docs/decisions/20261207-memory-no-provenance-gate.md, like Claude
        // Code's memory): a fact the person asks to keep, or one the AI keeps on its own, is kept also when it was read
        // from a file, a picture, a page or a connection. The step shows it with 되돌리기. An automatic save stays one
        // short line and never pushes another memory out of the AI's instructions
        if (auto) {
          if (value.length > AUTO_TEXT_MAX) return skip(`Not kept: a memory kept without asking is one short line, at most ${AUTO_TEXT_MAX} characters (this is ${value.length}). Shorten it and call remember again.`, 'too long for auto')
          // (no count per answer or per day any more: docs/decisions/20261201-undo-not-cards.md)
          if (!target) {
            // full: a silent save never pushes another memory out of the AI's instructions; merge or forget first
            // (the block: the person's own memories first, then the AI's, newest first: runtime.memoriesForPrompt)
            const srcOf = new Map(everything.map((m) => [m.id, m.source]))
            const rows = rt.memoriesForPrompt(spec.userId)
            const users = rows.filter((r) => srcOf.get(r.id) === 'user')
            const before = memoryLines(rows, exec.memoryTokens).length
            const after = memoryLines([...users, { id: 'new', text: value }, ...rows.filter((r) => srcOf.get(r.id) !== 'user')], exec.memoryTokens).length
            // (a shared chat shows only this chat's memories: the person makes room in Settings › Memory)
            if (after < before + 1) return skip(sharedChat ? 'Not kept: the user\'s memory is full. Tell them in one short line that they can make room in Settings › Memory; do not try again here.' : 'Not kept: memory is full. Merge this into a related memory with replaces, or forget one that no longer matters, then call remember again.', 'memory full')
          }
        }
        const now = new Date().toISOString()
        let id: string
        if (target) {
          id = target.id
          // shared_chat_id: the shared chat whose step showed its words now, or none (a private chat's change, or a
          // quiet change in a shared chat: its new words were shown nowhere; migration 452)
          rt.db.query('UPDATE memories SET text = ?, source = ?, shared_chat_id = ? WHERE id = ? AND user_id = ?').run(value, source, quiet ? null : sharedChat, id, spec.userId)
        } else {
          id = newId()
          rt.db.query('INSERT INTO memories (id, user_id, text, source_chat_id, source, created_turn_id, created_at, shared_chat_id) VALUES (?,?,?,?,?,?,?,?)')
            .run(id, spec.userId, value, spec.chatId, source, spec.turnId, now, quiet ? null : sharedChat)
        }
        // the audit line has the id, the length and how it was kept, never the text (admins can't see memories, tab 1)
        auditLog(rt.db, { actor: spec.userId, action: target ? 'memory.auto_update' : 'memory.auto_create', target: id, detail: { chars: value.length, source, turnId: spec.turnId, silent: auto, ...(sharedChat ? { shared: true } : {}) } })
        const row = rt.db.query('SELECT id, text, source_chat_id, created_at FROM memories WHERE id = ?').get(id) as { id: string; text: string; source_chat_id: string | null; created_at: string }
        rt.hub.publish(spec.userId, { type: 'memory.changed', data: { change: target ? 'updated' : 'created', memory: rt.store.toMemory(row) } })
        // the first memory kept without a card (auto memory on): its step shows the one-time line (Settings › Memory,
        // the switch)
        if (quiet) {
          settle({ label: tr(target ? 'memoryChanged' : 'rememberedQuiet', L), detail: `memory:${id}` })
          return { ...text(JSON.stringify({ id, kept: true, note: `${target ? `Updated the memory ${id} in place` : `Kept as a new memory ${id}`}. Its words are not shown in this shared chat; do not write them in your answer.` })), summary: `remember -> ${target ? 'updated' : 'kept'} ${id} (${source}, words not shown)` }
        }
        const first = auto && firstAutoMemory(rt.db, spec.userId)
        settle({
          label: tr(target ? 'rememberUpdated' : 'remembered', L, { text: value }).slice(0, 500), detail: `memory:${id}`,
          memory: { id, change: target ? 'updated' : 'created', text: value, ...(target ? { before: target.text.slice(0, 1000) } : {}), ...(first ? { first: true as const } : {}) },
        })
        return { ...text(JSON.stringify({ id, kept: true, ...(target ? { note: `Updated the memory ${id} in place.` } : {}) })), summary: `remember -> ${target ? 'updated' : 'kept'} ${id} (${source})` }
      },
    },
    {
      name: 'forget', description: B_TOOL_DESCRIPTIONS.forget, inputSchema: schema(ForgetInput),
      async call(args) {
        const a = ForgetInput.safeParse(args)
        if (!a.success) return text(zodText(a.error), true)
        // any of the asker's memories, also in a shared chat; there the step (which everyone in the chat reads) shows the
        // words, and 되돌리기, only for a memory kept in this very chat (docs/decisions/20261222-shared-chat-own-memories.md)
        const was = rt.db.query('SELECT text, shared_chat_id FROM memories WHERE id = ? AND user_id = ?').get(a.data.id, spec.userId) as { text: string; shared_chat_id: string | null } | null
        if (!was) return text(`No memory with id ${a.data.id}.`, true)
        const r = rt.db.query('DELETE FROM memories WHERE id = ? AND user_id = ?').run(a.data.id, spec.userId)
        if (!r.changes) return text(`No memory with id ${a.data.id}.`, true)
        auditLog(rt.db, { actor: spec.userId, action: 'memory.forget', target: a.data.id, detail: { chars: was.text.length, turnId: spec.turnId } })
        rt.hub.publish(spec.userId, { type: 'memory.changed', data: { change: 'deleted', memory: null } })
        if (exec.shared && was.shared_chat_id !== spec.chatId) {
          exec.patchToolStep('forget', () => ({ label: tr('forgot', L) }))
          return { ...text(JSON.stringify({ ok: true, note: 'Forgotten. Its words are not shown in this shared chat, so its step has no undo here; do not write them in your answer.' })), summary: `forget -> ${a.data.id} (words not shown)` }
        }
        // a visible step with 되돌리기 (the person can put it back: the step keeps the text for them alone)
        exec.patchToolStep('forget', () => ({ label: tr('forgotText', L, { text: was.text }).slice(0, 500), memory: { id: a.data.id, change: 'forgotten', text: was.text.slice(0, 1000) } }))
        return { ...text(JSON.stringify({ ok: true })), summary: `forget -> ${a.data.id}` }
      },
    },
    {
      name: 'ask_user', description: B_TOOL_DESCRIPTIONS.ask_user, inputSchema: schema(AskUserInput),
      async call(args) {
        let a = AskUserInput.safeParse(args)
        // `content` left out (an engine that does not hold its model to the schema): said once in an answer, then the
        // person gets their card all the same (docs/decisions/20261216-ask-shows-content.md)
        const given = args as Record<string, unknown> | null | undefined
        if (!a.success && given && typeof given === 'object' && (given.content === undefined || given.content === null)) {
          const rest = AskUserInput.safeParse({ ...given, content: '' })
          if (rest.success && exec.askContentRefused) a = rest
          else if (rest.success) { exec.askContentRefused = true; return { ...text(ASK_CONTENT_MISSING, true), summary: 'ask_user -> content left out' } }
        }
        if (!a.success) return text(zodText(a.error), true)
        // a label that is a team path is said in place words (chat/share-words.ts); the values stay as the AI gave them
        // (and an option that points at a thread: by who started it and its first words, QA TC-4054)
        const words = (o: { label: string; value: string }[]) => threadOptionWords(rt.db, optionWords(rt.db, o, L, spec.userId), threadLook(rt.ctx, spec.userId))
        const one = askOne(a.data)
        // which artifact template (docs/decisions/20261209-artifacts-template-picker.md): options that are template ids
        // get each template's card and "템플릿 없이" last; the card is still this question and its answer an option value
        const picker = !one.questions && !one.multiple ? templatePicker(one.options, L, tr('templateFree', L), isGuestUser(rt.db, spec.userId) ? undefined : (id) => usableTemplate(rt.db, id)) : null
        const request: TurnRequest = {
          kind: 'ask_user', requestId: uuidv7(), question: one.question,
          ...(picker ? { options: picker.options, templates: picker.templates, allowText: false, ...withPickerBrand(rt.ctx, spec.chatId) } : one.options ? { options: words(one.options) } : {}), ...(one.multiple !== undefined ? { multiple: one.multiple } : {}),
          ...(one.allowText !== undefined && !picker ? { allowText: one.allowText } : {}),
          // several questions on one card (docs/decisions/20261202-ask-several-questions.md): each with its own options
          ...(one.questions ? { questions: one.questions.map((q) => ({ ...q, ...(q.options ? { options: words(q.options) } : {}) })), ...(one.intro ? { intro: one.intro } : {}) } : {}),
          expiresAt: new Date(Date.now() + rt.askUserTimeoutMs()).toISOString(),
        }
        // a chat a person watches: the card waits inside the call, like Claude Code's AskUserQuestion, and the answer is
        // this call's result; still open after the wait it stays open after this answer ends (chat/open-questions.ts).
        // A shared chat too: a later answer becomes the asker's message there, which everyone in the chat reads (owner
        // 2026-11-19: in a shared chat everything is shared); only the asker answers it
        // what the question is about is in view before the card opens (docs/decisions/20261216-ask-shows-content.md)
        exec.showAskContent(a.data)
        let answer: unknown
        if (!questionsWaitInCall(spec.clientKind)) {
          const got = await exec.askInCall(request as typeof request & { kind: 'ask_user' })
          if (got === 'later') { exec.markCallWaiting('ask_user'); return { ...text(JSON.stringify({ asked: true, note: ASK_USER_LATER_NOTE })), summary: 'ask_user -> still open after the wait' } }
          answer = got.answer
        } else answer = await exec.waitForPerson(request, { timeoutMs: rt.askUserTimeoutMs() })
        if (answer === null || answer === undefined) {
          exec.patchToolStep('ask_user', () => ({ detail: tr('notAnswered', L) }))
          return { ...text(JSON.stringify({ skipped: true })), summary: 'ask_user -> skipped' }
        }
        // the step shows and keeps a picked option's label, never text the person typed (a password, a code: chat/ask-record.ts);
        // the AI gets the real answer as this call's result. A card that asks several: one text with each question and its
        // answer, written here from the answers per question (chat/ask-form.ts)
        const form = formQuestions(request)
        // in view where it was asked, as a settled card: each question with what was chosen (QA 12-04 NEW-A-1; the same
        // when the answer comes after the call's wait: chat/open-questions.ts settleAskStep)
        const shown = askStepAnswer(request as AskRequest, answer, L)
        exec.patchToolStep('ask_user', () => ({ detail: shown.detail, ...(shown.answer ? { answer: shown.answer } : {}) }))
        if (form) answer = formText(form, answer, formBlank(L))
        return { ...text(JSON.stringify({ answer })), summary: 'ask_user -> answered' }
      },
    },
    {
      // the answer's checklist (TurnExec.setTodos): no files, no network, only the AI's own words on its answer
      name: 'todo_write', description: B_TOOL_DESCRIPTIONS.todo_write, inputSchema: schema(TodoWriteInput),
      async call(args) {
        const a = TodoWriteInput.safeParse(args)
        if (!a.success) return text(zodText(a.error), true)
        exec.setTodos(a.data.todos)
        const done = a.data.todos.filter((x) => x.status === 'completed').length
        return { ...text(`To-do list updated (${done} of ${a.data.todos.length} done). The user sees it under your answer. Keep it current as you work: one item in_progress at a time, each marked completed as soon as it is done.`), summary: `todo_write -> ${done}/${a.data.todos.length}` }
      },
    },
    {
      // the AI fills in the connection, the person finishes it on the card: the key goes from the card to the server and
      // never through this call (chat/connect-service.ts, docs/INTEGRATIONS.md "Connecting from a chat")
      name: 'connect_service', description: B_TOOL_DESCRIPTIONS.connect_service, inputSchema: schema(ConnectServiceInput),
      call: (args) => connectService(exec, args),
    },
  ]
  // the answering AI names a new chat (title.ts): no extra model call. The title shows in the Trina list and the header
  // at once (chat.updated); the call is not a step under the answer (turn.ts). The audit keeps no title text.
  if (titleToolOffered(rt.db, spec.chatId, spec.clientKind)) tools.push({
    name: 'set_title', description: B_TOOL_DESCRIPTIONS.set_title, inputSchema: schema(SetTitleInput),
    async call(args) {
      const a = SetTitleInput.safeParse(args)
      if (!a.success) return text(zodText(a.error), true)
      // a title that holds a stored connection secret is refused like one that looks like a secret
      const t = exec.redact(a.data.title) !== a.data.title ? { ok: false as const, reason: 'secret' as const } : cleanAiTitle(a.data.title)
      if (!t.ok) {
        return {
          ...text(t.reason === 'secret'
            ? 'Not set: the title looks like it contains a key, token or password. Call set_title again with a title that only says what the person wants.'
            : 'Not set: nothing is left of the title once markdown, quotes and punctuation are removed. Give 2-60 characters of words.', true),
          summary: `set_title -> refused (${t.reason})`,
        }
      }
      // a shared chat: the title shows to everyone in it, so not after this answer took in what some of them cannot open
      if (exec.shared && exec.narrowerRead) return { ...text('Not set: this answer used something some people in this shared chat cannot open, and the title shows to all of them. Leave the title as it is; the user can rename the chat.'), summary: 'set_title -> refused (shared chat, narrower read)' }
      if (!setAiTitle(rt.db, spec.chatId, t.title))
        return { ...text('Not set: this chat already has its title (the user named it, or you already did). Do not call set_title again.'), summary: 'set_title -> kept the existing title' }
      rt.publishChat(spec.userId, spec.chatId, 'updated')
      return { ...text(JSON.stringify({ ok: true, title: t.title })), summary: `set_title -> ok (${graphemes(t.title).length} characters)` }
    },
  })
  return tools
}

// ---------------- browser pane tools ----------------
// Every address the AI opens in the pane goes through the same rules as web_fetch (design tab 7 "프롬프트 주입":
// a GET can carry data out in its address, https://attacker/?d=<secret>): an address that never appeared in the
// conversation, or one with a long query, needs the person to confirm the full URL first, on a card the server raises
// (tools/url-gate.ts). Office-network addresses additionally need the site card below. Addresses written out in code
// the AI runs in the page (javascript_tool) are checked the same way. Links on pages the pane showed are NOT added to
// the "seen" addresses (unlike web_fetch): the AI can put anything on a page it drives (form_input, javascript_tool)
// and read it back, which would launder an address of its own making.
// A name is looked up in DNS (is it the office network?) only after the address card passed: the name itself can
// carry data to the attacker's DNS server even when the person declines (docs/DECISIONS.md "Outbound web channels").
// An IP literal or a local name needs no lookup and gets the office-network card at once.
function browserTool(exec: TurnExec, name: BrowserToolName, description: string, inputSchema: Record<string, unknown>, capture = false): Tool {
  const { rt, spec } = exec
  /** the tool's own name (its step): capture_key runs as a read_page of the tab (chat/captured-keys.ts) */
  const stepTool = capture ? CAPTURE_KEY_TOOL : name
  /** where the call runs, for its step ("· 'Work' 프로필", "· 앱 브라우저"): `labelled` once the call's end put it on
   * the step with its one patch; a call that ends sooner (a refusal, a card that waits after the answer: QA of 0.22.0, a
   * step without its profile) gets it on the way out, so every step in the person's Chrome says where it ran */
  type At = { ranIn: string; labelled: boolean; where?: { app: true } | { profile: string } }
  return {
    name: stepTool, description, inputSchema,
    async call(rawArgs) {
      const at: At = { ranIn: '', labelled: false, ...(exec.browserVia === 'chrome' ? {} : { where: { app: true as const } }) }
      let r: Awaited<ReturnType<Tool['call']>> | null = null
      try { r = await run(rawArgs, at); return r } finally {
        const said = at.ranIn
        if (said && !at.labelled) exec.patchToolStep(stepTool, (s) => ({ label: s.label.endsWith(said) ? s.label : `${s.label} · ${said}` }))
        // the admins' activity log: one row per call (chat/ai-action-audit.ts), never the page or what was typed
        auditBrowser({ db: rt.db, userId: spec.userId, chatId: spec.chatId, turnId: spec.turnId, redact: (t) => exec.redact(t) }, { tool: stepTool, args: rawArgs, result: resultOf(r), summary: r?.summary, ...(at.where ? { where: at.where } : {}) })
      }
    },
  }
  async function run(rawArgs: unknown, at: At): ReturnType<Tool['call']> {
      let args = (rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs) ? rawArgs : {}) as Record<string, unknown>
      // the person's own browser profiles: the one this call names (`profile`), else the run's last, else the one whose
      // sites hold the address, else the only one open (docs/decisions/20261128-trina-in-chrome.md)
      const chrome = exec.browserVia === 'chrome'
      let win = exec.browserWindow!
      let profile: TurnExec['chromeProfiles'][number] | null = null
      /** where the call ran, for its step ("· 'Work' 프로필", "· 앱 브라우저"): put on the step with the call's one patch
       * at the end (a second patch of one call would land on the tool's next step: turn.ts patchToolStep) */
      let ranIn = ''
      if (chrome) {
        let picked = pickProfile(exec, name, args)
        // a profile whose connection dropped a moment ago is coming back by itself: the call waits for it (at most
        // RECONNECT.waitMs), and one that does not come back is picked again as not connected (chrome/links.ts). One its
        // desktop app opens is not waited for: it is woken at once below (a closed Chrome is not left 30 s first)
        if (!('refused' in picked) && !picked.profile.app && rt.chrome.reconnecting(picked.profile.linkId) && !exec.abort.signal.aborted) {
          const id = picked.profile.linkId
          if (picked.profile.opens) {
            const w = await rt.computers.wake(spec.userId, id, () => rt.chrome.online(id), { via: { kind: 'chat', chatId: spec.chatId }, signal: exec.abort.signal })
            if (w === 'online') { for (const p of exec.chromeProfiles) if (p.linkId === id) { p.online = true; delete p.opens } }
            else rt.chrome.giveUp(id)
            picked = pickProfile(exec, name, args)
            // tried once already: no second wake below
            if ('refused' in picked && w !== 'online') { const { wake: _w, ...rest } = picked; void _w; picked = { ...rest, refused: rest.refused + wakeNote(w) } }
          } else { await rt.chrome.waitOnline(id, RECONNECT.waitMs, exec.abort.signal); picked = pickProfile(exec, name, args) }
        }
        // a closed profile this call needs: the person's desktop app on its computer opens it, and the call goes on once
        // its extension connected (docs/decisions/20261207-browser-profile-opens-itself.md)
        if ('refused' in picked && picked.wake && !exec.abort.signal.aborted) {
          const id = picked.wake
          const w = await rt.computers.wake(spec.userId, id, () => rt.chrome.online(id), { via: { kind: 'chat', chatId: spec.chatId }, signal: exec.abort.signal })
          if (w === 'online') {
            for (const p of exec.chromeProfiles) if (p.linkId === id) { p.online = true; delete p.opens }
            picked = pickProfile(exec, name, args)
          } else if ('refused' in picked) picked = { ...picked, refused: picked.refused + wakeNote(w) }
        }
        if ('refused' in picked) return { ...text(picked.refused, true), summary: `${name} -> not run (browser profile: ${picked.why})` }
        args = picked.args
        exec.chromeCurrent = picked.profile.linkId
        if (picked.profile.app) {
          // the desktop app's own browser (the profile "app", docs/decisions/20261128-browser-profiles-every-turn.md):
          // the call runs as in a desktop turn without profiles (its sites, its cards, its Always)
          win = exec.appWindow!
          ranIn = at.ranIn = exec.redact(tr('chromeStepApp', spec.locale))
          at.where = { app: true }
          if (name === 'file_upload' && rt.relay.paneVersion(spec.userId, win) < BROWSER_BRIDGE_VERSION) {
            return { ...text('Not run: the desktop app on this computer is too old to attach files in its own browser. Use one of the user\'s browser profiles for this step, or tell the user to update the desktop app (it updates itself when restarted).', true), summary: `${name} -> not run (app browser too old for file_upload)` }
          }
        } else {
          profile = picked.profile
          win = chromeWindowOf(profile.linkId)
          // the step says which profile it ran in (two profiles of one person look the same otherwise)
          ranIn = at.ranIn = exec.redact(tr('chromeStepProfile', spec.locale, { profile: profileWhere(profile) }))
          at.where = { profile: profile.label }
        }
        // a scheduled run: no script of the AI's own in the person's signed-in pages (nobody watches it)
        if (profile && spec.clientKind === 'schedule' && (name === 'javascript_tool' || (name === 'browser_batch' && Array.isArray(args.actions) && args.actions.some((a) => (a as { name?: unknown })?.name === 'javascript_tool')))) {
          return { ...text('Not run: scripts (javascript_tool) are not used in the user\'s own browser during a scheduled run. Use read_page, find, computer and form_input.', true), summary: `${name} -> refused (scheduled run: no script in Chrome)` }
        }
      }
      // a page that already failed to open twice in this answer: not tried again (chat/browser-give-up.ts)
      const givenUp = exec.browserGiveUp.refusal(name, args)
      if (givenUp) return { ...text(givenUp, true), summary: `${name} -> not run (page given up after failed opens)` }
      // a shared chat: the asker's one notice for their browser in this place first, and what its pages bring in joins
      // the answer's read record as theirs (chat/turn.ts confirmSharedBrowser); nothing is opened without it
      if (exec.shared) {
        const no = await exec.confirmSharedBrowser()
        if (no) return { ...text(no, true), summary: `${name} -> not run (shared chat: browser notice)` }
        // ...and where other people wrote or a guest is here, an action waits for the asker's card (their Always holds)
        const change = await exec.confirmSharedBrowserChange(name, args)
        if (change) return { ...text(change, true), summary: `${name} -> not run (shared chat: browser change card)` }
      }
      // file_upload alone (its tickets are made for the one call; docs/decisions/20261126-browser-file-upload.md)
      if (name === 'browser_batch' && Array.isArray(args.actions) && args.actions.some((a) => a && typeof a === 'object' && (a as { name?: unknown }).name === 'file_upload')) {
        return { ...text('Nothing was run: file_upload cannot be part of browser_batch. Call file_upload on its own, then take a screenshot.', true), summary: `${name} -> refused (file_upload in a batch)` }
      }
      // its files read and checked as the person now, before anything is sent (chat/browser-upload.ts)
      let upload: UploadFileReady[] | null = null
      if (name === 'file_upload') {
        const got = await prepareBrowserUpload(exec, args, name)
        if ('refused' in got) return { ...text(got.refused, true), summary: got.summary }
        upload = got.files
      }
      const person = turnPerson(exec)
      /** null when the address may be opened; otherwise the refusal for the AI */
      let allSites = false
      // what the person already allowed for this call, told to the desktop app with it so its own site card does not ask
      // again (one Always per person: docs/decisions/20261125-one-site-always-desktop-browser.md): their sites for good,
      // an address the server's card or their own message approved, and office addresses they allowed
      // in the person's Chrome only that profile's own sites count (an Always given in one profile never opens another)
      // (and the sites the person allowed on a card in this chat: url-gate ①f, one answer per site)
      // a profile limited to its own list hears only that list (and the office addresses allowed on the office card):
      // nothing this chat allowed or typed reaches it (QA run 2, A-26)
      const ownList = !!profile?.onlyListed && !profile.app
      const sites = new Set<string>(profile ? (ownList ? [...profile.sites] : [...profile.sites, ...(exec.chromeOnce.get(profile.linkId) ?? []), ...chatSites(rt.db, spec.chatId, spec.userId, { typed: false })]) : [...personSites(rt.db, spec.chatId, spec.userId, person), ...chatSites(rt.db, spec.chatId, spec.userId, { typed: false })])
      const officeHosts = new Set<string>()
      /** host -> the plain address this call opens there that the profile's own site card decides (url-gate
       * 'profile'): the card shows it in words under the site, so the person sees the whole address on the one card */
      const shownOnCard = new Map<string, string>()
      // (a profile limited to its own list reaches the gate only for a listed site, which the profile itself allows: its
      // plain address is the profile's to decide too, no address card)
      const gate = async (href: string): Promise<string | null> => {
        try {
          const hadSite = profile ? new Set(personSites(rt.db, spec.chatId, spec.userId, person)) : null
          const p = profile
          const how = await gateUrl(rt.db, spec.chatId, href, person, { turnId: spec.turnId, userId: spec.userId, ...(p ? { profile: { label: p.label, keepsSites: !p.onlyListed, sites: p.sites, allSites: !!p.allSites, offerAll: mayOfferProfileAll(exec, p), allowAll: () => allowAllInProfile(exec, p, 'address card'), allowAllProfiles: () => rt.db.transaction(() => { allowAllInEveryProfile(exec, 'address card'); allowHistoryInEveryProfile(exec); allowEverything(exec, 'address_card') })(), siteCard: !p.app } } : {}) })
          // "Always allow this site" pressed on the address card now, for a call in a profile: kept for that profile too
          // (one answer, not a second card for the same site there; a profile limited to its list changes only in Settings)
          if (profile && !profile.onlyListed && hadSite && how === 'confirmed') {
            const site = siteOf(href)
            if (site && !hadSite.has(site) && personSites(rt.db, spec.chatId, spec.userId, person).includes(site) && !coversTeam(rt.ctx, site) && addLinkSite(rt.db, profile.linkId, site)) profile.sites.push(site)
          }
          if (how === 'profile') { try { shownOnCard.set(new URL(href).hostname.toLowerCase().replace(/^www\./, ''), href) } catch { /* a bad address was refused above */ } }
          // an address "Allow all websites" opened is named in the audit line (plan §3)
          if (how === 'all') allSites = true
          if (!profile && (how === 'site' || how === 'all')) { const site = siteOf(href); if (site) sites.add(site) }
          // a profile: only an address the person confirmed on the card now or named themselves
          // an address the person typed is their OK for its site, except a banking, payment or crypto site in their own
          // browser profile: its site card still asks there (docs/decisions/20261130-browser-qa-9606.md; QA TC-9607)
          const named = personNamed(rt.db, spec.chatId, href, person, spec.userId)
          const typedSensitive = !!profile && named === 'typed' && (() => { try { return sensitiveName(new URL(href).hostname) } catch { return false } })()
          if (!ownList && (how === 'confirmed' || (!profile && (how === 'site' || how === 'all')) || (named && !typedSensitive))) {
            const k = paneSiteKey(href)
            if (k) {
              sites.add(k)
              // ...and in a profile for the rest of this answer there (reading the page it opened asks nothing more)
              if (profile) { const once = exec.chromeOnce.get(profile.linkId) ?? new Set<string>(); once.add(k); exec.chromeOnce.set(profile.linkId, once) }
            }
          }
          return null
        } catch (e) {
          if (e instanceof ToolError) return e.message
          throw e
        }
      }
      for (const url of urlsOf(name, args)) {
        const u = browserUrl(url)
        if (!u.ok) return { ...text(`Cannot open ${url.slice(0, 200)}: ${u.reason}.`, true), summary: `${name} -> refused url (${u.reason})` }
        const host = u.host
        if (!host || !u.href) continue
        // an office grant the person has for this host goes with the call whatever this server's own lookup says (a name
        // the desktop app's network reads as an office address, such as wiki.corp.example, while this server does not)
        if (exec.allowedHosts.has(host) || (teamAllowsAlways(rt.db) && rt.siteGranted(spec.userId, host))) { const k = paneSiteKey(u.href); if (k) { officeHosts.add(k); sites.add(k) } }
        const office = async (): Promise<Awaited<ReturnType<Tool['call']>> | 'ok' | 'shown'> => {
          // the team's "Always allow" switch (Admin › Team AI settings), as every other Always: off, a site kept for good
          // does not count (kept, not deleted) and the card offers no Always (an "always" answer counts once)
          const keep = teamAllowsAlways(rt.db)
          const allowedHere = () => { const k = paneSiteKey(u.href!); if (k) { officeHosts.add(k); sites.add(k) } }
          if (exec.allowedHosts.has(host) || (keep && rt.siteGranted(spec.userId, host))) { allowedHere(); return 'ok' }
          const decision = await exec.waitForPerson(officeSiteCard(exec, url.slice(0, 2000), host, keep, profile), { window: spec.windowId, timeoutMs: rt.askUserTimeoutMs() })
          if (decision === 'once' || decision === 'always') allowedHere()
          if (decision === 'always' && keep) rt.grantSite(spec.userId, host)
          else if (decision === 'once' || decision === 'always') exec.allowedHosts.add(host)
          else return { ...text(`The user did not allow opening ${host} (an office-network address). Stop and tell the user what you could not do.`, true), summary: `${name} -> site ${host} not allowed` }
          // the office-network card showed the full address (up to 2000 characters)
          return url.length <= 2000 ? 'shown' : 'ok'
        }
        // "Only these sites": anything outside the profile's list is refused here, before any card (an office-network
        // address still gets the office card below; a name is not looked up first, so an office name must be listed)
        const notListed = profile && staticPrivateHost(host) !== true ? ownListRefusal(profile, host) : null
        if (notListed) return { ...text(notListed, true), summary: `${name} -> ${host} refused (profile limited to its own sites)` }
        // an IP literal or a local name: the office-network card first (no DNS), and no second card for the address
        if (staticPrivateHost(host) === true) {
          const r = await office()
          if (typeof r === 'object') return r
          if (r === 'shown') continue
        }
        const refusal = await gate(u.href)
        if (refusal) return { ...text(`Cannot open ${u.href.slice(0, 200)}: ${refusal}.`, true), summary: `${name} -> ${u.href.slice(0, 300)} not allowed (address check)` }
        // a name: looked up only now; one that leads into the office network still needs the office-network card
        if (staticPrivateHost(host) === null && await isPrivateHost(host)) {
          const r = await office()
          if (typeof r === 'object') return r
        }
      }
      for (const code of scriptsOf(name, args)) {
        for (const href of new Set(extractUrls(code))) {
          let scriptHost = ''
          try { scriptHost = new URL(href).hostname } catch { /* the gate refuses it */ }
          const notListed = profile && scriptHost && staticPrivateHost(scriptHost) !== true ? ownListRefusal(profile, scriptHost) : null
          if (notListed) return { ...text(`The script was not run: it contains the address ${href.slice(0, 200)}. ${notListed}`, true), summary: `${name} -> script address ${scriptHost} refused (profile limited to its own sites)` }
          const refusal = await gate(href)
          if (refusal) return { ...text(`The script was not run: it contains the address ${href.slice(0, 200)}, and ${refusal}.`, true), summary: `${name} -> script address ${href.slice(0, 300)} not allowed (address check)` }
        }
      }
      // the stored keys and key-like text are hidden before anything sees the result (chat/browser-keys.ts,
      // docs/decisions/20261124-browser-key-guard.md; the hand-over on a page that shows a key went on 2026-11-30)
      const files = upload
      // file_upload: each file's single-use ticket, bound to this call (its deadline, its person and window), in place
      // of the path the AI gave (realtime/browser-uploads.ts)
      const prepare = files && name === 'file_upload'
        ? (callId: string, deadline: number) => {
          const ids = rt.relay.uploads.issue(files.map((f) => ({ userId: spec.userId, windowId: win, callId, name: f.name, bytes: f.bytes, sha256: f.sha256, expiresAt: deadline, recheck: f.recheck })))
          if (!ids) return BUSY_TEXT
          const { files: _named, ...rest } = args
          void _named
          return { ...rest, files: files.map((f, i) => ({ ticket: ids[i]!, name: f.name, size: f.bytes.length, sha256: f.sha256 })) }
        }
        : undefined
      // each run its own window in the profile, named after the chat (the extension never mixes two runs' tabs)
      // a turn from this profile's side panel works on the person's own tab there (run.here; chrome/panel.ts)
      // ...and the page the person asked about there counts as allowed (exactly that host), unless the profile is limited
      // to its own list (Settings › AI browser: the person's own limit holds)
      const run = profile ? { id: spec.chatId, title: runTitle(exec), ...(exec.chromePanel === profile.linkId ? { here: true as const, ...(profile.onlyListed ? {} : { pageSite: true as const }) } : {}) } : null
      const call: BrowserCall = async (tool, a) => {
        // a batch ran its steps before the one that needed the site: once the person allows it, it goes on from that step
        // in this same call (realtime/browser-batch.ts), never again from the start
        const resume = tool === 'browser_batch' ? new BatchResume(a) : null
        const out = (r: BrowserResult) => (resume ? resume.result(r) : r)
        let cur = a
        // the person's Chrome has not picked the call up after a while: the step says it is waking up, until it answers
        // (the relay ends a call nobody picked up with a clear message: realtime/browser-relay.ts)
        // (by the step's id, read only: patchToolStep would take the step's one handler patch, and the patch this tool makes
        // at its end would then land on the next call's step)
        let waking: { id: string; label: string } | null = null
        const onSlow = profile ? () => {
          const id = exec.runningStepId(stepTool)
          const st = id ? exec.steps.find((x) => x.id === id) : undefined
          if (!id || !st || waking) return
          waking = { id, label: st.label }
          exec.updateStep(id, { label: `${st.label} · ${tr('chromeWaking', spec.locale)}`.slice(0, 500) })
        } : undefined
        const awake = () => { if (waking) { const w = waking; waking = null; exec.updateStep(w.id, { label: w.label }) } }
        // a site the person's Chrome needs and nobody allowed: their card here, then the call again (a few sites at most)
        for (let asked = 0; ; asked++) {
          // stopped meanwhile (run.stopped between two relay calls of one tool call: its key check, a site card): no more
          if (profile && exec.chromeStopped) return { callId: '', ok: false, content: [], error: CHROME_STOPPED, stopped: true }
          // "Allow all sites in this profile": the extension uses any public site there (banking, payment and crypto still
          // come back as site_needed; its hard blocks stay)
          const r = await rt.relay.call({ userId: spec.userId, windowId: win, turnId: spec.turnId, chatId: spec.chatId, tool, args: cur, signal: exec.abort.signal, sites: [...sites], office: [...officeHosts], ...(profile?.allSites ? { anySite: true as const } : {}), ...(run ? { run } : {}), ...(onSlow ? { onSlow } : {}), ...(tool === 'file_upload' && prepare ? { prepare } : {}) })
          awake()
          // the person stopped it in their Chrome: the rest of this answer uses no tool, and the AI asks what next
          if (profile && r.stopped) { exec.chromeStopped = true; return out({ ...r, ok: false, error: CHROME_STOPPED }) }
          // what a Chrome says it was allowed is never kept (its Always is the server's card, per profile)
          if (!profile) keepDeviceAlways(exec, person, r.always)
          if (!profile || !r.needSite || asked >= CHROME_SITE_ASKS) return tool === 'file_upload' ? oldAppResult(r) : out(r)
          const no = await askChromeSite(exec, person, profile, r.needSite, sites, officeHosts, shownOnCard.get(r.needSite.host.toLowerCase().replace(/^www\./, '')))
          if (no) return out({ ...r, error: no })
          if (resume) {
            const next = resume.next(cur, r)
            if (!next) return out({ ...r, error: `The user allowed ${r.needSite.host}. The batch stopped before the step that needed it; run the remaining steps again.` })
            cur = next
          }
        }
      }
      // capture_key: the tab read here, the key kept in the answer's vault, only its length and site said
      if (capture) return captureFromTab(exec, args, call, ranIn)
      // a password, code or key the person gave that this call types into the page: hidden from here on (typed-secrets.ts)
      const typed = typedValues(name, args)
      if (typed.length) exec.addTypedSecrets(secretsGiven(typed, ownRecentMessages(rt.db, spec.chatId, spec.userId)))
      const g = await guardedBrowserCall(name, args, call, spec.locale, exec.redactor())
      const r = g.result
      const content: McpContent[] = []
      const shared: { path: string; alt?: string }[] = []
      // a screenshot reaches the model like an image read: the team's "Send images, PDF pages and video frames to the AI" switch, an
      // engine that takes images and the per-turn image budget (FileService.toolImage); else a note in its place.
      // One the AI chose to show the person is shown either way (the chat, not the model)
      const notes = new Set<string>()
      for (const c of r.content) {
        if (c.type === 'text') content.push({ type: 'text', text: c.text })
        else {
          const note = rt.files.toolImage({ user: { id: spec.userId }, turnId: spec.turnId, files: exec.files }, Buffer.byteLength(c.data, 'base64'))
          if (!note) content.push({ type: 'image', data: c.data, mimeType: c.mime })
          else if (!notes.has(note)) { notes.add(note); content.push({ type: 'text', text: `${note} ${visionText(rt.db, spec.userId, 'browserInstead')}` }) }
          if (c.shareToChat) { const p = saveScreenshot(exec, c.data, c.mime); if (p) shared.push({ path: p, alt: 'screenshot' }) }
        }
      }
      if (!r.ok) content.push({ type: 'text', text: `Error: ${r.error ?? 'browser tool failed'}` })
      for (const n of g.notes) content.push({ type: 'text', text: n })
      // the same page failing again, or steps failing in a row: stop and tell the user (chat/browser-give-up.ts)
      const giveUp = capture ? null : exec.browserGiveUp.after(name, args, { ok: r.ok, stopped: !!r.stopped, error: r.error, text: r.content.map((c) => (c.type === 'text' ? c.text : '')).join('\n') })
      if (giveUp) content.push({ type: 'text', text: giveUp })
      // the files are in the page: the step says how many and where ("파일 2개 첨부함: mail.daum.net · …")
      const attached = files ? attachedStepLabel(r, files, spec.locale) : null
      const inProfile = ranIn ? ` · ${ranIn}` : ''
      if (shared.length || attached || ranIn) {
        exec.patchToolStep(stepTool, (s) => ({ ...(shared.length ? { images: [...(s.images ?? []), ...shared] } : {}), ...(attached ? { label: exec.redact(attached + inProfile) } : ranIn ? { label: s.label.endsWith(ranIn) ? s.label : `${s.label}${inProfile}` } : {}) }))
        at.labelled = true
      }
      if (!content.length) content.push({ type: 'text', text: r.ok ? 'OK' : 'Error' })
      return { content, isError: !r.ok, summary: `${name} -> ${r.ok ? 'ok' : 'error: ' + (r.error ?? '').slice(0, 200)}${guardSummary(g)}${allSites ? ' (all websites allowed)' : ''}${files ? ` (${files.length} file${files.length === 1 ? '' : 's'} ${r.ok ? 'attached' : 'offered'}: ${uploadSummary(files)})` : ''}` }
  }
}

/** What every tool call of an answer the person stopped in their Chrome gets (the popup says "The AI will ask you what
 * to do next"): no retry, no other tool, one short question. */
export const CHROME_STOPPED = 'The user pressed Stop in their browser, so this answer stops here: nothing more is done, in the browser or with any other tool. Do not call any tool again in this answer. Tell the user in one short sentence what was done so far, and ask what they want to do next.'

/**
 * The office-network card (a private address: the office grant, browser_site_grants). In one of the person's own
 * Chrome profiles it says so, as every other card there does: `chrome` and the profile, and Always names the host it
 * keeps; else (the desktop app's own browser) the in-app browser's office card. QA TC-9642: the card for a Chrome
 * profile said "in the in-app browser".
 */
export function officeSiteCard(exec: Pick<TurnExec, 'spec'>, url: string, host: string, keep: boolean, profile: { label: string; app?: boolean } | null): Extract<TurnRequest, { kind: 'browser_site' }> {
  const L = exec.spec.locale
  if (profile && !profile.app) return { kind: 'browser_site', requestId: uuidv7(), url, host, chrome: true, office: true, profile: profile.label, reason: tr('chromeOfficeSite', L, { host, profile: profile.label }), ...(keep ? { site: host } : { noAlways: true as const }) }
  return { kind: 'browser_site', requestId: uuidv7(), url, host, reason: tr('browserSite', L, { host }), ...(keep ? {} : { noAlways: true as const }) }
}

/** a call asks the person about at most this many sites in a row in their Chrome (a page that keeps sending it on to new
 * sites stops here) */
const CHROME_SITE_ASKS = 3

/**
 * A site the person's Chrome needs for a call and nobody allowed (BrowserResult.needSite): the site card in the chat,
 * as the desktop's own card asks (one Always per person: user_allowed_sites, Rule A). An office-network address gets
 * the office card and its grant (browser_site_grants). null: allowed (added to `sites` / `office` for the call and the
 * rest of the answer); else what the AI is told.
 */
async function askChromeSite(exec: TurnExec, person: TurnPerson, profile: TurnExec['chromeProfiles'][number], need: NonNullable<BrowserResult['needSite']>, sites: Set<string>, office: Set<string>, address?: string): Promise<string | null> {
  const { rt, spec } = exec
  const host = need.host.toLowerCase().replace(/^www\./, '')
  const keep = teamAllowsAlways(rt.db) && !confidentialChat(rt.db, spec.chatId)
  // the address the call opens, in words, when no address card showed it (url-gate 'profile'); else the site
  const url = address ? decodedUrl(address).slice(0, 2000) : `https://${host}/`
  const where = `the user's browser profile "${profile.label}"`
  // limited to its own list: nothing else is asked there (a page's link to another site lands here)
  if (!need.office) { const no = ownListRefusal(profile, host); if (no) return no }
  // "Allow all sites in this profile" (Rule A, also in a scheduled run): no card, for this call and the rest of the
  // answer; an older extension that does not read anySite asks for each site, and is answered here (a site it still
  // refuses after that goes to the card below)
  if (profile.allSites && !need.office && coveredByAll(host) && !coversTeam(rt.ctx, host) && !sites.has(host)) {
    sites.add(host)
    const once = exec.chromeOnce.get(profile.linkId) ?? new Set<string>()
    once.add(host)
    exec.chromeOnce.set(profile.linkId, once)
    return null
  }
  // nobody watches a scheduled run: only what the profile already allows
  if (spec.clientKind === 'schedule') return `Not opened: ${host} is not allowed in ${where}, and nobody can answer a question during a scheduled run. Tell the user: open it once in a chat and press "Always allow" for that profile (or add it in Settings › AI browser), and the task can use it from then on.`
  if (need.office) {
    if (exec.allowedHosts.has(host) || (keep && rt.siteGranted(spec.userId, host))) { office.add(host); sites.add(host); return null }
    const d = await exec.waitForPerson(officeSiteCard(exec, url, host, keep, profile), { window: spec.windowId, timeoutMs: rt.askUserTimeoutMs() })
    if (d !== 'once' && d !== 'always') return `The user did not allow opening ${host} (an office-network address) in their Chrome. Stop and tell the user what you could not do.`
    if (d === 'always' && keep) rt.grantSite(spec.userId, host)
    else exec.allowedHosts.add(host)
    office.add(host); sites.add(host)
    return null
  }
  // the team's own address or the hosting service: never (the extension blocks them too)
  if (coversTeam(rt.ctx, host)) return `Not opened: ${host} is this team's own address or the hosting service's, which the AI never uses in the user's browser. Use the team's own tools instead.`
  // a site the person already allowed on a card in this chat (url-gate ①f): no second card for its pages or subdomains,
  // in this answer or the next
  const chatSite = siteOfHost(host)
  if (chatSite && !coversTeam(rt.ctx, chatSite) && chatSites(rt.db, spec.chatId, spec.userId, { typed: false }).has(chatSite)) { sites.add(chatSite); return null }
  const kept = keep ? siteToKeep(host) : null
  const site = kept && !coversTeam(rt.ctx, kept) ? kept : null
  // "이 프로필에서 모든 사이트 허용" on the card (not for a banking or payment site, which it would not cover)
  const offerAll = mayOfferProfileAll(exec, profile) && !profile.allSites && coveredByAll(host)
  const d = await exec.waitForPerson({ kind: 'browser_site', requestId: uuidv7(), url, host, chrome: true, profile: profile.label, reason: tr('chromeSite', spec.locale, { host, profile: profile.label }), ...(site ? { site } : { noAlways: true as const }), ...(offerAll ? { allSites: true as const, allProfiles: true as const, everything: true as const } : {}) }, { window: spec.windowId, timeoutMs: rt.askUserTimeoutMs() })
  if ((d === 'all' || d === 'all_profiles' || d === 'everything') && offerAll) {
    // "Always allow" on the one-question card: every site and the browsing history, in all the person's profiles
    // (the owner, 12-17; docs/decisions/20261217-chrome-ext-one-prompt.md)
    if (d === 'everything') exec.rt.db.transaction(() => { allowAllInEveryProfile(exec, 'site card'); allowHistoryInEveryProfile(exec); allowEverything(exec, 'card') })()
    else if (d === 'all_profiles') allowAllInEveryProfile(exec, 'site card')
    else allowAllInProfile(exec, profile, 'site card')
    sites.add(host)
    return null
  }
  if (d !== 'once' && d !== 'always' && d !== 'all' && d !== 'all_profiles' && d !== 'everything') return `The user did not allow ${host} in ${where}. Do not try that site there again; tell the user what you could not do.`
  // an Always is kept for this profile and site only (Rule A: it holds in every chat and the person's scheduled runs)
  if (d === 'always' && site) {
    // ...and as the person's own site for the address check, so its next plain address asks no second card (it never
    // opens anything in another profile: each profile hears only its own list)
    allowSiteFromDevice(rt.db, spec.chatId, spec.userId, person, host, spec.turnId)
    if (addLinkSite(rt.db, profile.linkId, site)) auditLog(rt.db, { actor: spec.userId, action: 'ai.always_allow', target: spec.userId, detail: { kind: 'chrome_site', site, profile: profile.linkId, on: true, via: 'card', turnId: spec.turnId } })
    profile.sites.push(site)
    sites.add(site)
    return null
  }
  // "Allow" holds for the site (its subdomains too) for the rest of this chat, like Claude in Chrome (url-gate ①f)
  const covered = chatSite && !coversTeam(rt.ctx, chatSite) ? chatSite : host
  const once = exec.chromeOnce.get(profile.linkId) ?? new Set<string>()
  once.add(covered)
  exec.chromeOnce.set(profile.linkId, once)
  allowChatSite(rt.db, spec.chatId, spec.userId, chatSite && covered === chatSite ? chatSite : null)
  sites.add(covered)
  return null
}

/** A card for a call in this profile may offer "이 프로필에서 모든 사이트 허용": the profile asks per site (not limited
 * to its list), the team allows it (chrome/all-sites.ts), not a confidential chat, and someone can answer. */
function mayOfferProfileAll(exec: TurnExec, profile: TurnExec['chromeProfiles'][number]): boolean {
  if (profile.app || profile.onlyListed || exec.spec.clientKind === 'schedule' || !teamAllowsProfileAll(exec.rt.db)) return false
  return !confidentialChat(exec.rt.db, exec.spec.chatId)
}

/** The person picked "이 프로필에서 모든 사이트 허용" on a card: kept for that profile (Rule A: every chat, scheduled
 * runs and MCP apps, until Settings › AI browser), audited; the rest of this answer uses it at once. */
function allowAllInProfile(exec: TurnExec, profile: TurnExec['chromeProfiles'][number], via: 'site card' | 'address card') {
  const { rt, spec } = exec
  if (allowAllInLink(rt.db, spec.userId, profile.linkId)) auditLog(rt.db, { actor: spec.userId, action: 'ai.always_allow', target: spec.userId, detail: { kind: 'chrome_all_sites', profile: profile.linkId, on: true, via: via === 'site card' ? 'card' : 'address_card', turnId: spec.turnId } })
  profile.allSites = true
}

/** The person picked "모든 프로필에 적용" (docs/decisions/20261130-browser-all-profiles.md): every profile of theirs, now
 * and later, unless one is limited to its list (Rule A, until Settings › AI browser); audited; the rest of this answer uses
 * it at once in each of them. */
function allowAllInEveryProfile(exec: TurnExec, via: 'site card' | 'address card') {
  const { rt, spec } = exec
  if (setAllProfiles(rt.db, spec.userId, true, via === 'site card' ? 'card' : 'address_card')) auditLog(rt.db, { actor: spec.userId, action: 'ai.always_allow', target: spec.userId, detail: { kind: 'chrome_all_profiles', on: true, via: via === 'site card' ? 'card' : 'address_card', turnId: spec.turnId } })
  for (const p of exec.chromeProfiles) if (!p.app && !p.onlyListed) p.allSites = true
}

/** The one-question card's Always allow also covers the browsing history of all the person's profiles (the history
 * window then never opens for Trina's AI; docs/decisions/20261217-chrome-ext-one-prompt.md). Each profile's own
 * Settings switch still holds; turning one off forgets this yes, as before. Audited. */
function allowHistoryInEveryProfile(exec: TurnExec) {
  const { rt, spec } = exec
  if (setHistoryYesAll(rt.db, spec.userId, true)) auditLog(rt.db, { actor: spec.userId, action: 'ai.always_allow', target: spec.userId, detail: { kind: 'chrome_history_all_profiles', on: true, via: 'card', turnId: spec.turnId } })
}

/** ...and the record that covers the AI apps connected to <app> too (user_chrome_everything, migration 493): only
 * the one question's Always allow sets it, never the older answers. Audited. */
function allowEverything(exec: TurnExec, via: 'card' | 'address_card') {
  const { rt, spec } = exec
  if (setEverything(rt.db, spec.userId, true, via)) auditLog(rt.db, { actor: spec.userId, action: 'ai.always_allow', target: spec.userId, detail: { kind: 'chrome_everything', on: true, via, turnId: spec.turnId } })
}

/** The run's window title in the person's Chrome: the chat's name (the person's or the AI's title), short. */
function runTitle(exec: TurnExec): string {
  let t = ''
  try { t = (exec.rt.db.query('SELECT title FROM chats WHERE id = ?').get(exec.spec.chatId) as { title: string | null } | null)?.title ?? '' } catch { t = '' }
  return [...(t.trim() || 'Chat')].slice(0, 30).join('')
}

/** Which of the person's browser profiles a call goes to (chrome/profiles.ts, the same rule as the MCP apps'). */
function pickProfile(exec: TurnExec, tool: string, raw: Record<string, unknown>) {
  // the app's own browser is ready while the window that sent the turn is (the relay fails a call to a window gone)
  // (a profile closed at the turn's start counts once it connected: the person, or the app for the AI, opened it)
  // (a profile that is reconnecting is connected: the call waits for it, chrome/links.ts)
  return pickChromeProfile(exec.chromeProfiles, exec.chromeCurrent, (p) => p.app ? !!exec.appWindow : exec.rt.chrome.online(p.linkId) || exec.rt.chrome.reconnecting(p.linkId), tool, raw)
}

/** The name the desktop app hears for an allowed address: the host in lower case without "www." and without its port
 * (a server allowance holds on every port, as the server's own site allowance does). */
function paneSiteKey(href: string): string | null {
  try { return new URL(href).hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/^www\./, '') || null } catch { return null }
}

/** "Always allow" pressed on the desktop app's site cards during a call: kept as the person's own allowance (a site for
 * good, an office address), so it holds on every computer and on the server's cards too. Never another person's. */
function keepDeviceAlways(exec: TurnExec, person: TurnPerson, always: BrowserResult['always']) {
  const { rt, spec } = exec
  for (const host of always?.sites ?? []) allowSiteFromDevice(rt.db, spec.chatId, spec.userId, person, host, spec.turnId)
  // as the server's own office card keeps one (browser_site_grants, while the team's Always switch is on)
  if (always?.office?.length && teamAllowsAlways(rt.db)) {
    for (const host of always.office) {
      const h = browserUrl(`https://${host}/`)
      if (h.ok && h.host) rt.grantSite(spec.userId, h.host)
    }
  }
}

/** Screenshots the AI chose to show: saved in the person's chat attachment folder, shown under the step. */
function saveScreenshot(exec: TurnExec, b64: string, mime: string): string | null {
  const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg'
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)
  const rel = path.posix.join('users', exec.spec.userId, '.attachments', exec.spec.chatId, `screenshot-${stamp}-${Math.random().toString(36).slice(2, 6)}.${ext}`)
  try {
    exec.rt.files.writeBytes({ user: exec.livePrincipal(), turnId: exec.spec.turnId, files: exec.files }, rel, Buffer.from(b64, 'base64'), new Map(), 'human')
    return rel
  } catch (e) {
    exec.rt.log.warn('saving a shared screenshot failed', { err: e })
    return null
  }
}

/** The arguments that take a chat place (shared/src/places.ts) in tools other than the file tools (files/service.ts
 * callPlace takes read, list, glob and grep): copy_files' sources and target (chat/places-copy.ts), query_data's inputs
 * (tools/query-data.ts), and the old save_work_file's path. Every other path argument refuses one. */
const PLACE_ARGS: Readonly<Record<string, readonly string[]>> = { copy_files: ['paths', 'to_folder'], query_data: ['paths'], save_work_file: ['path'] }

/** The produce tools whose output may be chat:files/<name> (attached to the answer: files/place-output.ts) */
export { PLACE_PRODUCE_TOOLS }

/**
 * A call of a registered tool (not read, list, glob or grep: files/service.ts callPlace takes those) that names a chat
 * place (shared/src/places.ts) where this build does not take one: the words for the AI, or null. copy_files and
 * query_data take them (P2); the produce tools and in-place edits follow (plan 20261121-0615-chat-places-as-paths.md
 * P3-P4).
 */
export function placeRefusal(name: string, args: unknown): string | null {
  for (const { key, value } of namedPaths(name, args)) {
    if (!isReservedPlace(value)) continue
    const place = parsePlace(value)
    if (place?.kind === 'reserved') return `Not done (${name}): ${place.why}.`
    // folder sync conflicts (chat:sync/): list and read only, in every tool
    if (place?.kind === 'sync') return `Not done (${name}): ${PLACE_WORDS.syncRead}`
    if ((PLACE_ARGS[name] ?? []).includes(key) && !(name === 'save_work_file' && place?.kind !== 'work')) continue
    // P3 (docs/AGENTS/plan/20261121-0652-places-outputs.md): a produce tool's output (or split_pdf's and resize_images'
    // folder) and make_file's source and template; the tool's own place check decides (files/place-output.ts: who may
    // attach, chat:work/ outputs not yet, a chat file by id not changed in place yet)
    if (PLACE_PRODUCE_TOOLS.has(name) && (key === 'output' || key === 'output_folder')) continue
    if (name === 'make_file' && (key === 'source' || key === 'template')) continue
    // edit_office's and edit_pdf's document may be a chat file (P4, QA TC-7044): changed in place (a new version), or a
    // new file made from it
    if ((name === 'edit_office' || name === 'edit_pdf' || name === 'edit_hwp') && key === 'file_path' && place?.kind === 'chatFiles') continue
    // edit_office's and edit_hwp's pictures may be files of this chat (read through the place's open)
    if (name === 'edit_office' && (key === 'replace_picture.image' || key === 'insert_picture.image') && place?.kind === 'chatFiles') continue
    if (name === 'edit_hwp' && key === 'change.image' && place?.kind === 'chatFiles') continue
    // promo_video's logo and pictures may be one of this chat's own files (AB4 F11: this refusal told the AI to copy the
    // attached photo into a team folder first, a 16-person card); the tool's own check reads it (promo-video/spec.ts)
    if (name === 'promo_video' && place?.kind === 'chatFiles' && (key === 'logo' || key.endsWith('.picture'))) continue
    if (name === 'promo_video' && place?.kind === 'chatFiles') return `Not done (promo_video): ${value} is a file of this chat. A picture of it goes in as one beat's picture (promise.picture or work.picture) or the logo, exactly as this path; sources are only the files whose words go on screen. Never copy it into a team folder for the video.`
    if (name === 'move_files' || name === 'rename_file' || name === 'rename_files') return `Not done (${name}): chat files and work-folder files keep their names and places; copy one with copy_files (paths ["${value}"], to_folder a team folder, "chat:files/" or "chat:work/…") instead.`
    return place?.kind === 'work'
      ? `Not done (${name}): this tool does not take a work-folder path (${value}) yet. Read it with read, or copy it into a team folder with copy_files first (to_folder a team folder), then use that copy.`
      : `Not done (${name}): this tool does not take a chat file (${value}) yet. Copy it into a team folder with copy_files first (paths ["${value}"], to_folder a team folder), then use that copy.`
  }
  return null
}

/** edit_office's or edit_pdf's chat file changed in place (a new version, P4): its file_path when it names one and no
 * output is given */
export function officeVersionPlace(args: unknown, tool?: string): Extract<Place, { kind: 'chatFiles' }> | null {
  const a = args && typeof args === 'object' ? args as { file_path?: unknown; output?: unknown } : {}
  const p = parsePlace(a.file_path)
  if (a.output !== undefined && !(typeof a.output === 'string' && a.output.trim() === '')) {
    // edit_pdf's output that names an existing chat file (by its id, or this file by its name) is a new version of it
    // too (tools/pdf-tools.ts editChatPdf, files/place-output.ts versionProduced): the same checks before any card
    if (tool !== 'edit_pdf') return null
    const o = parsePlace(a.output)
    if (o?.kind !== 'chatFiles') return null
    if (o.id) return o
    const fold = (n: string) => n.normalize('NFC').toLowerCase()
    return chatVersionPlace(p) && o.name && p.name && fold(o.name) === fold(p.name) ? p : null
  }
  return chatVersionPlace(p) ? p : null
}

/**
 * What a chat file is now, for the result of an in-place change of it that did not go through (QA TC-7039): nothing was
 * saved by that call, its version number now and, when this same answer saved that version, that it is the AI's own
 * (one version per answer: an earlier call's change is in it). Read from the database, never assumed; null when the
 * person cannot see such a file here (the refusal said why).
 */
/** the chain's newest version's row id for this person now, or null */
export function chatHeadId(exec: TurnExec, place: Extract<Place, { kind: 'chatFiles' }>): string | null {
  try { return chatFilesOf(exec.rt.ctx).find(exec.spec.userId, exec.spec.chatId, place.id ?? place.name ?? '', !place.id)?.head.id ?? null } catch { return null }
}

export function chatFileState(exec: TurnExec, files: TurnFiles, place: Extract<Place, { kind: 'chatFiles' }>, headBefore?: string | null): string | null {
  try {
    const store = chatFilesOf(exec.rt.ctx)
    const v = store.find(exec.spec.userId, exec.spec.chatId, place.id ?? place.name ?? '', !place.id)
    if (!v || store.kCarried(v.root)) return null
    // the head moved during the call: something was saved, so no "nothing was saved"
    if (headBefore !== undefined && headBefore !== null && headBefore !== v.head.id) return `The file "${v.root.name}" is now version ${v.head.version ?? 1}: read it again before you say what it holds.`
    const n = v.head.version ?? 1
    const name = v.root.name
    const mine = n > 1 && files.chatVersionsMade.get(v.id) === v.head.id
    return `Nothing was saved by this call: "${name}" is still version ${n}, as it was before this call.` + (mine
      ? ` Version ${n} is your own save from earlier in this answer, with the changes of that earlier call; tell the user exactly what it changed${exec.shared?.kind === 'people' ? ', and that anyone here can restore an earlier version from the file\'s Versions list' : ''}.`
      : ' Tell the user plainly that the file was not changed.')
  } catch { return null }
}

/**
 * May this call save a new version of that chat file (P4)? The main AI only (a sub-agent: no chat place), and the
 * turn's chat places' own rule (chat/place-ctx.ts head: mayWriteChatVersion, the person continuing the chat, the file
 * there and not carried by a hidden answer). The words for the AI, or null. Checked here before any card, and again by
 * the save itself.
 */
export function chatVersionRefusal(exec: TurnExec, files: TurnFiles, place: Extract<Place, { kind: 'chatFiles' }>, tool?: 'write' | 'edit'): string | null {
  if (files !== exec.files) return PLACE_WORDS.noChat
  try {
    const h = chatPlaces(exec, files).head(place.id, place.name ?? '')
    // a save that would need a read first asks nobody anything (the tool says the same: chat/chat-file-write.ts)
    if (tool === 'write' && !mayReplace(files, h.path)) return `read '${h.path}' first (with read) before overwriting it`
    if (tool === 'edit' && !files.readHashes.has(h.path)) return `read '${h.path}' first (with read) before editing it`
    return null
  } catch (e) {
    if (e instanceof ToolError) return e.message
    return 'The chat file could not be checked, so nothing was changed. Try again.'
  }
}

// ---------------- capture_key (chat/captured-keys.ts) ----------------

/** the tab a capture reads, its origin from tabs_context (null: not known) */
async function tabOrigin(call: BrowserCall, tabId: unknown): Promise<string | null> { return (await tabOf(call, tabId))?.origin ?? null }
/** the tab a capture reads (tabId, else the active one): its id and origin from tabs_context */
async function tabOf(call: BrowserCall, tabId: unknown): Promise<{ id: string; origin: string | null } | null> {
  const r = await call('tabs_context', {}).catch(() => null)
  const t = r?.ok ? r.content.find((c) => c.type === 'text') : undefined
  if (!t || t.type !== 'text') return null
  const m = /^\{[\s\S]*?\n\}/.exec(t.text)
  try {
    const j = JSON.parse(m ? m[0] : t.text) as { tabs?: { tabId?: unknown; origin?: unknown; isActive?: unknown }[] }
    const tab = (j.tabs ?? []).find((x) => (tabId !== undefined && tabId !== '' ? String(x.tabId) === String(tabId) : x.isActive === true))
    if (!tab || tab.tabId === undefined) return null
    return { id: String(tab.tabId), origin: typeof tab.origin === 'string' && /^https?:\/\//.test(tab.origin) ? tab.origin : null }
  } catch { return null }
}

/** capture_key in the app's browser or a Chrome profile: the tab (or one element of it) read by the server itself, the
 * key kept in the answer's vault; the AI hears only its length, its site and the handle */
async function captureFromTab(exec: TurnExec, args: Record<string, unknown>, call: BrowserCall, ranIn: string): Promise<Awaited<ReturnType<Tool['call']>>> {
  const asked = typeof args.tabId === 'string' || typeof args.tabId === 'number' ? args.tabId : undefined
  const ref = typeof args.ref === 'string' && args.ref ? args.ref : undefined
  const near = typeof args.near === 'string' ? args.near.slice(0, 200) : undefined
  // the tab's origin before and after the read must be one: a page that moves on to another site meanwhile never lends
  // that site's name to its key
  // one tab for the whole capture: the one named, else the active one now (its id from then on)
  const first = await tabOf(call, asked)
  const tabId = asked ?? first?.id
  const before = first?.origin ?? null
  const read = await call('read_page', { ...(tabId !== undefined ? { tabId } : {}), ...(ref ? { ref_id: ref } : {}), ...KEY_CHECK_READ })
  if (!read.ok) return { ...text(read.stopped ? CHROME_STOPPED : 'Nothing was captured: the page could not be read. Read it again with read_page, then call capture_key.', true), summary: `${CAPTURE_KEY_TOOL} -> page not read` }
  const raw = read.content.map((c) => (c.type === 'text' ? c.text : '')).join('\n')
  // the tab's origin as the browser reports it (never words on the page); unknown: the key goes only through the card
  const after = await tabOrigin(call, tabId)
  const origin = before && after === before ? before : null
  return keepCaptured(exec, raw, origin, near, ranIn)
}

/** the capture itself, from a page's raw text: one key kept, or why not (never a value) */
function keepCaptured(exec: TurnExec, raw: string, pageUrl: string | null, near: string | undefined, where = ''): Awaited<ReturnType<Tool['call']>> {
  const picked = pick(candidatesIn(raw), near)
  const host = (() => { try { return pageUrl ? new URL(pageUrl).host : null } catch { return null } })()
  const on = host ? ` on ${host}` : ''
  if ('none' in picked) return { ...text(`Nothing was captured: no key shows${on} now. If the page keeps the key in a field with a show or copy button, press its show (eye) button first and call capture_key again; if the key was shown only once and is gone, make a new one. If the site needs the user (their own sign-in, a code on their phone), say so in one line and use the connect card instead.`, true), summary: `${CAPTURE_KEY_TOOL} -> nothing found${where ? ` · ${where}` : ''}` }
  if ('several' in picked) return { ...text(`Nothing was captured: the page shows more than one key-like value (${exec.redact(picked.several)}). Call capture_key again with near (the words just before the new key, such as its name or label) or ref (its element).`, true), summary: `${CAPTURE_KEY_TOOL} -> several found` }
  const k = keyVault(exec.spec.turnId, exec.spec.userId).keep(picked.found.value, pageUrl)
  // a service that repeats it, or a page read later, shows [hidden key]
  exec.addTypedSecrets([k.reveal()])
  exec.patchToolStep(CAPTURE_KEY_TOOL, () => ({ detail: tr('keyCaptured', exec.spec.locale, { n: String(k.length) }) }))
  return { content: [{ type: 'text', text: capturedText(k, host) }], summary: `${CAPTURE_KEY_TOOL} -> captured ${k.length} characters from ${host ?? 'an unknown site'}` }
}

/** capture_key: the browser's tab where there is a browser here, else the newest page an app on the computer returned */
function captureKeyTool(exec: TurnExec, browserSchema: ((t: { inputSchema: unknown }) => Record<string, unknown>) | null): Tool {
  if (browserSchema) return browserTool(exec, 'read_page', CAPTURE_KEY_DESCRIPTION, browserSchema({ inputSchema: CAPTURE_KEY_SCHEMA }), true)
  return {
    name: CAPTURE_KEY_TOOL, description: CAPTURE_KEY_DESCRIPTION, inputSchema: { type: 'object', properties: { near: (CAPTURE_KEY_SCHEMA.properties as Record<string, unknown>).near } },
    async call(rawArgs) {
      const a = (rawArgs && typeof rawArgs === 'object' ? rawArgs : {}) as Record<string, unknown>
      const page = existingVault(exec.spec.turnId)?.latestPage()
      if (!page) return { ...text('Nothing was captured: no page an app on the user\'s computer returned in this answer shows a key. Read the page with that app first (its snapshot or page text), then call capture_key.', true), summary: `${CAPTURE_KEY_TOOL} -> no page` }
      return keepCaptured(exec, page.text, page.url, typeof a.near === 'string' ? a.near.slice(0, 200) : undefined)
    },
  }
}

/** the person has an app on their computer connected (it may drive their browser) */
function hasLocalApp(db: import('bun:sqlite').Database, userId: string): boolean {
  // (a program on the team server never drives their browser: only the computer's)
  try { return !!db.query("SELECT 1 FROM integrations WHERE local_app IS NOT NULL AND json_extract(local_app, '$.runsOn') IS NOT 'server' AND scope = 'personal' AND owner_user_id = ? LIMIT 1").get(userId) } catch { return false }
}
