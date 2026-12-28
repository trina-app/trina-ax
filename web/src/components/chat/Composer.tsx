// The message box: auto-growing text, Enter sends (Shift+Enter new line, IME-safe), attachments (button, drag and
// drop, paste, camera on phones) uploaded right away (chunked when large; components/chat/ComposerFiles.tsx, which the
// Trina side chat's box uses too), voice input → transcription job → text,
// engine / model choice, stop while an answer runs. The draft text is kept per chat across reloads.
// While an answer runs the box stays usable: Enter (or the clock button next to Stop) hands the message to the chat,
// which keeps it waiting and sends it when the answer is done (store/sendQueue.ts). While the AI waits for an answer
// to its question (an ask_user card), sending answers that question instead (lib/askAnswer.ts): text only, attached
// files stay in the box for the next message.
// The attach button opens a small menu (on a phone the attach sheet every message box has: AttachSheet.tsx): upload from
// this computer, or add files of the team folder (TeamFilePicker), which are attached as references (POST /api/attachments/team-file) and shown as chips with a folder icon. Team
// files also arrive from the file screen / preview ("Ask AI about this", "Add to current chat", drag from the preview).
// Files from this computer dropped anywhere on the chat's page, Home or a project's page go into the box (components/FileDropZone.tsx).
// "/" at the start lists the team skills (SkillMenu); "#" lists my team chat rooms and puts the one picked in the message
// as a token that carries its id (RoomRefMenu, docs/DECISIONS.md "내 AI 채팅에서 대화방 읽기").
// The box is one frame, as AI apps have it (QA TC-1400): the text on top and one row under it inside the frame
// (ComposerToolbar: + · the box's choices … the engine picker · mic · send). Nothing of it sits under the frame but the
// computer's note. The engine picker is for people who may choose one, when two or more engines are switched on or the
// one engine has two or more models (EngineMenu showsEnginePicker, AP-032). Below 768px too, in every AI chat box
// (private, shared, project chats and Home): one box for every kind of chat (phone review 12-11; a private chat's plain
// box was one line before, as a room's is, rooms/RoomComposer.tsx, and cut its placeholder).
// Voice input (lib/useVoiceInput.ts, components/VoiceBar.tsx): the mic in the box right before send (as in ChatGPT's
// box), holding Space in the box on a computer, or a finger held on the mic; the words go to the end of the box, never
// sent by themselves.
// Text that looks like a key or password waits for "Send anyway" (SecretWarning): a message goes to the AI provider
// and stays in the chat; a service's key belongs in the connect card the AI shows.
// A shared project chat (docs/DECISIONS.md "Shared project chats"): while someone else's question is answered a line
// above the text says whose (`note`) and what is sent now waits for it (`later`: the clock button, as while my own answer
// runs; docs/decisions/20261118-shared-chat-queued-sends.md); `hold` keeps the text unsent with its line; a file from
// this computer is saved in the project folder and a line under the chips says so (`sharedUploads`; offered only to
// someone who may write that folder, else team files only: no computer or camera, no pasted or dropped files).
// Every chat's box says who sees the chat (`who`, components/chat/WhoSees.tsx, docs/DECISIONS.md "Who sees it, always"):
// on a computer after the note in the row under the box, on a phone as the one line under it.
// Text put in the box for the person (a chosen suggestion, 자연스러운 글's request, a recovery draft) is focused with the
// caret at its end, so what they type or paste next follows it (a caret left at the start put a pasted text before
// "/humanizer …" and broke the command). A request that needs the person's own text after it (`waitsFor`) is not sent
// alone: send waits and a quiet line under the box says what to add.
// Where the caller takes them (`sendWhileUploading`: an AI chat's box, a new chat's, a chat's comments), Send works while
// files from this computer are still uploading, as in Slack (docs/decisions/20261210-send-while-uploading.md): the
// message goes into the chat at once with those files' progress, the box is empty again, and the message is posted once
// they are up (`onSend`'s `uploads`; store/chats.ts, store/peopleMessages.ts). A team file being attached (a quick check)
// is still waited for.
import { draftBaseKey, prefilled, type Provenance } from '../../lib/provenance'
import clsx from 'clsx'
import { Hourglass, Zap } from 'lucide-react'
import { useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react'
import { isUuid7, MESSAGE_ATTACHMENTS_MAX, MESSAGE_TEXT_MAX, nearestEffort, type Attachment, type Effort, type EngineId, type UserRef } from '@mycel/shared/api'
import { errorText, isApiError, isConnectionError } from '../../lib/api'
import { textOverLimit } from '../../lib/longPaste'
import { waitForUpdate, waitsForUpdate } from '../../lib/serverUpdating'
import { markBusy } from '../../lib/busy'
import { readDraft, writeDraft } from '../../lib/localData'
import { mergeDraft } from '../../lib/composerDraft'
import { useVoiceInput } from '../../lib/useVoiceInput'
import { useEndAfterRecording } from '../../lib/autoGrow'
import { micState, voiceBlockedHere } from '../../lib/voice'
import { useConfidentialChat } from '../../lib/confidential'
import { registerComposer, registerComposerFiles } from '../../lib/teamAttach'
import { useLocale, useT } from '../../i18n'
import { useMe } from '../../store/session'
import { ComposerFileList, SharedUploadLine, useComposerFiles, useFileDrop } from './ComposerFiles'
import { useDropTarget } from '../FileDropZone'
import { LEVEL_KEY, onlyModels, showsEnginePicker } from './EngineMenu'
import { levelsFor, ModelPicker, pickerButtonText } from './ModelPicker'
import { useEngines } from '../../store/engines'
import { useMediaQuery } from '../ui'
import { useSaysConnection } from '../LoadError'
import { useSkillMenu } from './SkillMenu'
import { useSecretHold } from './SecretWarning'
import { SkillChip } from './SkillChip'
import { ROOM_TOKEN_CLASS, useRoomRefMenu } from './RoomRefMenu'
import { mentionTokenClass } from '../rooms/useMentionMenu'
import { fromWire } from '../../lib/roomRefs'
import { AttachMenu } from '../composer/AttachMenu'
import { ComposerField } from '../composer/ComposerField'
import { ComposerShell } from '../composer/ComposerShell'
import { composerHint } from '../composer/hint'
import type { Unsent } from '../composer/ComposerNotices'
import { AutoModePill, autoModeSaved } from './AutoModePill'
import { useDemoOut } from '../../store/demo'
import { desktop } from '../../lib/desktop'
import { everyoneCount, useChatMentionMenu } from './ChatMentionMenu'

/** effort: the depth (빠르게 · 보통 · 꼼꼼하게); undefined / null = not chosen (the person's or the team's default) */
export interface EngineChoice { engine: EngineId | undefined; model: string | null | undefined; effort?: Effort | null }
/** `prepareDraft`: text the app puts in the box (lib/provenance.ts: `base`, the app's own words, by default all of
 * `request`; the person's own message taken back: '').
 */
export interface ComposerHandle { prepareDraft: (request: string, base?: string) => void; focus: () => void }
/** A shared chat (docs/decisions/20261211-comments-under-answers.md): who "@" may mention (the people who see the chat
 * now; a mention makes their notice), and, for a comment box (`comment`: under an answer, on the chat, a guest whose AI
 * is off), that it goes to the people at once with its own placeholder. Without `comment` the box asks Trina, as in any
 * chat. `above`: a line above the text (the chatter hint) */
export interface ComposerGroup { people: readonly UserRef[]; meId: string; comment?: boolean; placeholder?: string; above?: (text: string, clear: () => void) => ReactNode
  /** a comment box may offer "@전체" (docs/decisions/20261221-comment-mention-everyone.md): how many it tells, as the
   * server counts it (GET …/mention-people `everyone`; absent: not offered) */
  everyone?: number }


export default function Composer({
  ref,
  draftId,
  ensureChat,
  running,
  onSend,
  answering,
  choiceWaiting,
  onStop,
  engine,
  onEngine,
  engines,
  models,
  initialText,
  autoFocus,
  focusKey,
  placeholder,
  footer,
  who,
  skill,
  hold,
  note,
  later = false,
  sharedUploads,
  projectId,
  waitsFor,
  blocked,
  blockedAction,
  tools,
  aiBand = false,
  reportBox = false,
  group,
  sendWhileUploading = false,
}: {
  ref?: Ref<ComposerHandle>
  /** chat id, or "new" / "project:<id>" for a chat not created yet */
  draftId: string
  /** the chat to upload attachments into (creates it on the first attachment of a new chat) */
  ensureChat: () => Promise<string>
  running: boolean
  /** the box of an AI chat has no "@" people, also when it is shared or a project's: a person is mentioned in a
   * thread under an AI answer (docs/decisions/20261122-ai-session-no-main-mention.md) */
  /** `provenance`: what of `text` the app put in the box (lib/provenance.ts). `plain`: the same message as people read
   * it, without the AI's tokens (a "#" room by its name as the box shows it, a skill chip by its title): what a group
   * chat sends to people (pages/Chat.tsx onBoxSend) */
  /** `uploads`: files from this computer still on their way, handed over to the message (lib/sendUploads.ts): it is
   * posted once they are up */
  onSend: (text: string, attachments: Attachment[], provenance: Provenance, plain?: string, uploads?: string[]) => Promise<void>
  /** Send works while files from this computer upload: they are handed over to the message and passed as `onSend`'s
   * `uploads`, which the caller must post with (docs/decisions/20261210-send-while-uploading.md). Off: Send waits for
   * every upload, as before */
  sendWhileUploading?: boolean
  /** the AI waits for the answer to its question in this chat: sending answers it with the text */
  /** `onAnswer`: the box's text answers the AI's question, with what of it the app put there (lib/provenance.ts) */
  answering?: { question: string; onAnswer: (a: { text: string; provenance: Provenance }) => Promise<void> }
  /** a card in this chat waits for a choice only its own buttons make (a server safety check, a browser site,
   * connecting a service) */
  choiceWaiting?: boolean
  onStop: () => Promise<void>
  engine: EngineChoice
  /** only for people who may pick the engine (store/session canChooseEngine): without it there is no picker */
  onEngine?: (e: EngineChoice) => void
  /** the engines this person may pick (switched on) */
  engines?: EngineId[]
  /** models per engine */
  models?: Partial<Record<EngineId, { id: string; label: string }[]>>
  initialText?: string
  autoFocus?: boolean
  /** a new value takes the focus again while `autoFocus` is on (Home asked for once more while it is on show) */
  focusKey?: string
  /** the empty box's hint, when it is not the usual one (a project's page) */
  placeholder?: string
  /** a short note in the row under the box (the chat's "AI can make mistakes"); computers only */
  footer?: string
  /** who sees the chat (components/chat/WhoSees.tsx): after `footer` in the row under the box on a computer, the one line
   * under the box on a phone */
  who?: ReactNode
  /** a skill chosen for the message (a member's first question from a team link): shown as a chip by its title, the
   * box holding only the question; sending puts "/<name> " in front, so the skill runs as from the "/" menu */
  skill?: { name: string; title: string } | null
  /** this line above the text, and nothing is sent until it goes (the text stays): the earlier answer is still ending */
  hold?: string
  /** a line above the text that does not stop a send (a shared chat: whose question is being answered) */
  note?: string
  /** what is sent now waits under the conversation although no answer of mine runs (a shared chat: someone else's turn,
   * or their messages wait): the clock button and placeholder, as while an answer runs, without Stop */
  later?: boolean
  /** a shared project chat: a file from this computer is saved in its project folder (the server's doing), and a line
   * under the chips says so and how many people see it there (`audience`). `allowed` false: the person may not write
   * that folder (Project.chatUploads, Chat.shared.canUpload), so files come from the team folder only */
  sharedUploads?: { audience: number; allowed?: boolean; kind?: 'project' | 'people'; /** only I wrote in it and no guest is in it (Chat.shared.solo): Auto works as in my own chat */ solo?: boolean }
  /** the chat's project: its own skills are in the "/" menu (docs/DECISIONS.md "Project skills") */
  projectId?: string | null
  /** the box was filled with a request that needs the person's own text after it (자연스러운 글's "/humanizer 아래 글을
   * …:"): while the box holds only `text` (and no file), nothing is sent and `hint` shows under the box */
  waitsFor?: { text: string; hint: string }
  /** nothing can answer yet (Home without AI, QA TC-5447): the text stays unsent, and once something is typed this line
   * under the box says why */
  blocked?: string
  /** the way out next to `blocked` (Home: "Connect AI"): with it, the line is a notice with this button, not a grey line */
  blockedAction?: ReactNode
  /** quiet choices of this box in its bottom row right after +: who sees a team project's new chat (NewChatComposer) */
  tools?: ReactNode
  /** "no usable AI" above the box (chat/AiAccessBanner.tsx) */
  aiBand?: boolean
  /** the desktop app puts its run card just above this box: tell it where the box is (an AI chat's box only) */
  reportBox?: boolean
  /** a shared chat drawn as a group chat: the switch, the reply's chip, "@" people (ComposerGroup) */
  group?: ComposerGroup
}) {
  const t = useT()
  const locale = useLocale()
  const me = useMe()
  const userId = me?.user.id ?? '-'
  // voice input off (Admin > Team settings): no mic for members, a hint to the setting for admins
  const mic = micState(me)
  // the chat voice input is for (a new chat has none yet: the server then answers for a new chat); a confidential
  // chat's recording never goes to an outside speech service
  const voiceChatId = isUuid7(draftId) ? draftId : null
  const confidential = useConfidentialChat(voiceChatId)
  // the draft is kept as it is sent: "#" tokens with their rooms' ids, shown in the box as "#<title>" (lib/roomRefs.ts)
  const [initial] = useState(() => fromWire(initialText ?? readDraft(userId, draftId)))
  const [text, setText] = useState(initial.text)
  // what the app put in the box (lib/provenance.ts): a suggestion or a link's prompt it opened with, a skill form's
  // message, a recovered draft. Kept with the draft; only what the person changes or adds to it counts as typed (the
  // server works it out, as for an Edit). Gone once the box is sent or emptied
  const baseKey = draftBaseKey(draftId)
  const [base, setBase] = useState(() => (initialText !== undefined ? initial.text : readDraft(userId, baseKey)))
  const addBase = (more: string) => { if (more.trim()) setBase((b) => (b.trim() ? `${b}\n${more}` : more)) }
  // the chosen skill's chip (taken out with its X: the question then goes without the skill)
  const [chosen, setChosen] = useState(skill ?? null)
  const skillMenu = useSkillMenu(text, setText, projectId, (message, written) => { setText(message); addBase(written) })
  const taRef = useRef<HTMLTextAreaElement>(null)
  // a confidential chat keeps to its local tools: no room is read there, so "#" lists none (closed while not known);
  // nor while the box answers the AI's question (that answer is plain text, it carries no room)
  const roomMenu = useRoomRefMenu({ text, setText, input: taRef, initial: initial.picked, enabled: confidential === false && !answering })
  const wired = roomMenu.wire(text)
  // "@" in a group chat's box: Trina first, then the people who see the chat (ChatMentionMenu.tsx); not while the box
  // answers the AI's question
  const mention = useChatMentionMenu({ text, setText, input: taRef, people: group?.people ?? [], meId: group?.meId ?? '', enabled: !!group && !answering, ai: false, everyone: everyoneCount(group) })
  // every token of the box, in order: the "#" rooms and the "@" mentions (never overlapping: a mention starts with "@")
  const tokenList = [...roomMenu.ranges.map((r) => ({ start: r.start, end: r.end, kind: 'room' })), ...mention.tokens.filter((m) => !roomMenu.ranges.some((r) => m.start < r.end && m.end > r.start))].sort((a, b) => a.start - b.start)
  // a comment box (docs/decisions/20261211-comments-under-answers.md): it goes to the people at once, also while Trina
  // works. The chat's own box always asks Trina (no "@Trina" routing any more)
  const toPeople = !!group?.comment
  const caretNext = useRef<number | null>(null)
  useLayoutEffect(() => {
    const c = caretNext.current
    const el = taRef.current
    if (c === null || !el) return
    caretNext.current = null
    el.focus()
    el.setSelectionRange(c, c)
  })
  const [error, setError] = useState<string | null>(null)
  // the error that is the AI limit used up: a known state, shown as a calm notice, never in red (owner rule; QA TC-2491)
  const [limitText, setLimitText] = useState<string | null>(null)
  // the send failed for the connection (lib/api.ts isConnectionError): the calm line under the box, the text kept in it
  // and [다시 시도], never red and never sent by itself (docs/DECISIONS.md "How we show errors"). 'updating': Trina is
  // updating (lib/serverUpdating.ts): the line says so and the box sends it once by itself when the server is back
  const [unsent, setUnsent] = useState<Unsent>(false)
  // it says the connection is down: a notice of the same page (Home's 「팀에 준비된 것」) does not say it again
  useSaysConnection(!!unsent && !error)
  // files from this computer: everywhere but a shared chat whose project folder the person may not write
  const computer = sharedUploads?.allowed !== false
  // the chips live outside the component too (components/chat/ComposerFiles.tsx, lib/teamAttach stash): leaving the
  // page and coming back, or adding files one at a time from the file screen, keeps what was attached for this draft
  // until it is sent or removed
  const { files, live, uploading, attaching, sendingUploads, ready, takeForSend, addFiles, addTeamFiles, removeFile, onPaste } = useComposerFiles({ userId, draftId, ensureChat, onError: setError, computer })
  // files on their way count as the message's content where they go with it once they are up (`sendWhileUploading`)
  const withFiles = ready.length + (sendWhileUploading ? sendingUploads.length : 0)
  // what Send waits for: a team file being attached, and, where the box does not hand uploads over, any upload
  const filesBusy = attaching || (!sendWhileUploading && uploading)
  // a shared chat: when someone else's turn starts or ends, the line above the text says so; a refusal shown before
  // ("○○님의 질문에 답하는 중이에요") would only repeat it or go stale
  useEffect(() => { setError(null) }, [hold, note])
  const [sending, setSending] = useState(false)
  /** the text looks like a key: sending waits for "Send anyway" or "Edit" (a changed text asks again) */
  const secret = useSecretHold(text)
  // files from this computer dropped anywhere on the chat's page, Home or a project's page (their FileDropZone) come here,
  // with the box's own checks: none for someone who may not write a shared chat's project folder, no more in a full box.
  // Outside such a page the box takes them on itself, and refuses them in the same case (the not-allowed cursor, no
  // highlight).
  // A team file dragged from the file screen, a preview or a message goes on the box only.
  const noComputer = computer ? null : t('drop.noComputer')
  const inZone = useDropTarget({ files: (all, folders) => void addFiles(all, folders), refusal: () => noComputer ?? (live.length >= MESSAGE_ATTACHMENTS_MAX ? t('composer.tooMany', { n: MESSAGE_ATTACHMENTS_MAX }) : null) })
  const { drag: dragOver, refusal: dropRefused, dropProps } = useFileDrop({ files: inZone ? undefined : (all, folders) => void addFiles(all, folders), teamPath: (path) => void addTeamFiles([{ path }]), refusal: (kind) => (kind === 'files' ? noComputer : null) })
  const drag = dragOver && !dropRefused
  const rootRef = useRef<HTMLDivElement>(null)
  // the desktop app's run card goes just above the box (docs/decisions/20261206-terminal-pane-removed.md): where the
  // box is, whenever it moves or changes size; none once the box is gone. The app takes only part of it
  // (desktop/src/common/run-card-place.ts): a wrong box can only put the card elsewhere near the bottom
  useEffect(() => {
    const bridge = desktop()?.terminalChat
    const el = rootRef.current
    if (!reportBox || !bridge || !el) return
    let last = ''
    const send = () => {
      const r = el.getBoundingClientRect()
      const box = { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) }
      const key = JSON.stringify(box)
      if (key !== last) { last = key; bridge.composerBox(box) }
    }
    send()
    const ro = new ResizeObserver(send)
    ro.observe(el)
    ro.observe(document.documentElement)
    window.addEventListener('resize', send)
    return () => { ro.disconnect(); window.removeEventListener('resize', send); bridge.composerBox(null) }
  }, [reportBox])
  const voice = useVoiceInput({
    input: taRef,
    root: rootRef,
    text,
    replace: (next) => {
      setText(next)
      roomMenu.track()
    },
    append: (said) => setText((cur) => (cur.trim() ? `${cur.trimEnd()} ${said}` : said)),
    chatId: voiceChatId,
    blocked: voiceBlockedHere(me, confidential),
    enabled: mic === 'on' && !sending,
    menuOpen: skillMenu.open || roomMenu.open || mention.open,
    onError: setError,
    afterFocus: roomMenu.track,
  })
  const transcribing = voice.transcribing
  const answeringId = useId()

  useImperativeHandle(ref, () => ({
    prepareDraft(request, written = request) {
      // Recovery is a draft edit, never a send. Keep text and all attachment states intact.
      // Do not race a send or voice transcription that will replace the current text.
      if (running || sending || voice.busy) return
      setText((current) => mergeDraft(current, request))
      addBase(written)
      // once the merged text is in the box: the caret after it
      requestAnimationFrame(() => focusAtEnd(taRef.current))
    },
    focus() {
      taRef.current?.focus()
    },
  }), [running, sending, voice.busy])

  useEffect(() => writeDraft(userId, draftId, wired), [userId, wired, draftId])
  useEffect(() => writeDraft(userId, baseKey, base), [userId, base, baseKey])
  // an emptied box holds nothing of the app's any more
  useEffect(() => { if (!text.trim() && base) setBase('') }, [text, base])
  // "the message is still here" no longer holds once the box is emptied
  useEffect(() => { if (!text.trim()) setUnsent(false) }, [text])
  // a non-empty draft (or an upload: useComposerFiles) means "don't reload the page by yourself" after an update
  useEffect(() => (text.trim() ? markBusy('draft') : undefined), [text])

  // below 768px (the phone top bar and tabs): attach and voice go inside the box, as in a room's box
  const phone = useMediaQuery('(max-width: 767.98px)')
  // free roam with the questions used up: the box says so itself (HN QA 12-05: it kept "Ask anything" while it did not send)
  const demoOut = useDemoOut()
  const hint = demoOut ? t('demo.free.outPlaceholder') : group?.placeholder && !transcribing && !answering ? group.placeholder : composerHint(t, { transcribing: transcribing ? voice.transcribingText : null, answering: !!answering, waiting: running || later, choice: choiceWaiting, own: placeholder ?? t('composer.placeholder'), phone })
  // back after a recording: the newest words in sight, as they were while recording
  useEndAfterRecording(taRef, voice.recording, voice.busy, text)

  // a box opened with text in it (a chosen suggestion): the caret after the text, never before it
  useEffect(() => {
    if (autoFocus && window.matchMedia?.('(pointer: fine)').matches && !document.querySelector('[role="dialog"]')) focusAtEnd(taRef.current)
  }, [autoFocus, focusKey])

  const addTeamRef = useRef(addTeamFiles)
  addTeamRef.current = addTeamFiles
  useEffect(() => registerComposer(draftId, (paths) => addTeamRef.current(paths.map((path) => ({ path })))), [draftId])
  // files and a text from the phone's share sheet (components/ShareInSheet.tsx "Ask"): into this box, never sent by itself
  const addFilesRef = useRef(addFiles)
  addFilesRef.current = addFiles
  useEffect(() => registerComposerFiles(draftId, (handed, said) => {
    if (handed.length) void addFilesRef.current(handed)
    if (said) setText((cur) => (cur.trim() ? `${cur.trimEnd()}\n${said}` : said))
  }), [draftId])

  // the request alone, nothing of the person's own after it yet (a file attached is their text: it can go, but not one
  // whose upload failed, which is not sent)
  const waiting = !!waitsFor && !answering && !withFiles && text.trim() === waitsFor.text.trim()
  // typed (or attached) while nothing can answer: held, with its line under the box
  const held = !!blocked && !answering && (text.trim().length > 0 || withFiles > 0)
  // its line in view as it appears, and again on Enter (launch QA w18: at 1440×900 Home's no-AI notice sat under the
  // fold and typing seemed to do nothing). Only the nearest scroll: a box already in view does not move
  const heldLine = useRef<HTMLElement>(null)
  const revealHeld = () => requestAnimationFrame(() => heldLine.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' }))
  useEffect(() => { if (held) revealHeld() }, [held])
  // also while an answer runs: the chat keeps the message waiting and sends it when the answer is done. An answer to
  // the AI's question is the text alone (an upload in progress does not hold it up).
  // a free-roam demo whose AI is used up (store/demo.ts): nothing goes to the AI any more; one line under the box says so
  // a box of nothing but "@" never sends (QA 12-10: a bare "@" went out)
  const bareAt = /^\s*@\s*$/.test(text)
  const canSend = demoOut || bareAt ? false : answering
    ? !sending && !voice.busy && text.trim().length > 0
    : (!hold || toPeople) && !blocked && !waiting && !sending && !filesBusy && !voice.busy && (text.trim().length > 0 || withFiles > 0 || !!chosen)

  // onClick hands submit the click event: "Send anyway" goes through send(true)
  const submit = () => send(false)
  const showError = (e: unknown) => {
    const text = errorText(e, locale, t('error.network'))
    setError(text)
    setLimitText(isApiError(e, 'budget_exceeded') ? text : null)
  }
  const send = async (anyway: boolean) => {
    if (held) revealHeld()
    if (!canSend) return
    if (!secret.pass(anyway)) return
    setSending(true)
    setError(null)
    setUnsent(false)
    if (answering) {
      // a failure (the question was answered in another window or closed meanwhile) keeps the text and says why
      try {
        await answering.onAnswer({ text, provenance: prefilled(base) })
        setText('')
        setBase('')
        roomMenu.reset()
        writeDraft(userId, draftId, '')
      } catch (e) {
        if (isConnectionError(e)) setUnsent(waitsForUpdate(e) ? 'updating' : 'connection')
        else showError(e)
      } finally {
        setSending(false)
      }
      return
    }
    // the chip is the command: "/<name> question" (the space after the name keeps it a command, as the "/" menu writes it)
    // a "#" room goes as its token (its id), so the AI reads exactly that room
    const body = chosen ? `/${chosen.name} ${wired}`.trimEnd() : wired
    // longer than a message holds (typed or dictated; a long paste went in as a file): said here, the text kept
    if (textOverLimit(body)) {
      setSending(false)
      return setError(t('composer.textTooLong', { max: MESSAGE_TEXT_MAX.toLocaleString(locale) }))
    }
    let take: Awaited<ReturnType<typeof takeForSend>> | null = null
    try {
      // an Auto mode choice still being saved: the turn starts with it (AutoModePill)
      await autoModeSaved()
      // the finished files, and the ones still uploading handed over to the message (it is posted once they are up)
      take = await takeForSend(sendWhileUploading)
      // its only content was a file whose chat could not be made (it stays in the box): nothing is sent, never an empty
      // message; the box says the connection failed
      if (!body.trim() && !take.attachments.length && !take.uploads.length) {
        take.back()
        setError(t('error.network'))
        return
      }
      const ups = take.uploads.length ? take.uploads : undefined
      // (a shared chat's box: the words as the box shows them too, for its "@" people; a comment is those words, never a
      // room's id token or a "/name" command)
      if (group) await onSend(body, take.attachments, prefilled(base), chosen ? `${chosen.title} ${text}`.trimEnd() : text, ups)
      else await onSend(body, take.attachments, prefilled(base), undefined, ups)
      setText('')
      setBase('')
      roomMenu.reset()
      mention.reset()
      setChosen(null)
      writeDraft(userId, draftId, '')
      take.sent()
    } catch (e) {
      // not sent: the uploads stay in the box
      take?.back()
      if (isConnectionError(e)) setUnsent(waitsForUpdate(e) ? 'updating' : 'connection')
      else showError(e)
    } finally {
      setSending(false)
    }
  }

  // Trina was updating: once the server is back the box's text goes, once (an emptied box, or a send meanwhile, ends the
  // wait: the line is gone then)
  const sendRef = useRef(send)
  sendRef.current = send
  useEffect(() => {
    if (unsent !== 'updating') return
    let live = true
    void waitForUpdate().then(() => { if (live) void sendRef.current(false) })
    return () => { live = false }
  }, [unsent])

  const stop = async () => {
    setError(null)
    await onStop()
  }

  // the API engine has one model (the owner's): its name shows even when none was picked
  const shownModel = engine.engine && (engine.model ? models?.[engine.engine]?.find((m) => m.id === engine.model)?.label ?? engine.model : engine.engine === 'api' ? models?.api?.[0]?.label : undefined)
  // the picker: for people who may choose, with two or more engines or one engine with two or more models (AP-032);
  // with one engine it lists that engine's models only
  const pick = onEngine && showsEnginePicker(engines ?? [], models) ? onEngine : undefined
  const modelsOnly = onlyModels(engines ?? [])
  // the depth (빠르게 · 보통 · 꼼꼼하게): a row under the models when the engine takes one; the button names it only when it
  // is not 보통 ("Claude · Opus · 꼼꼼하게")
  const takesEffort = useEngines((s) => s.effort)
  const effortLevels = useEngines((s) => s.efforts)
  const billing = useEngines((s) => s.billing)
  const teamEffort = useEngines((s) => s.defaultEffort)
  const teamEngine = useEngines((s) => s.defaultEngine)
  const effortOn = !!takesEffort[engine.engine ?? teamEngine]
  // the level the engine takes: the picker's tick and the button
  const levels = levelsFor(engine.engine ?? teamEngine, effortLevels)
  const effortNow: Effort | null = effortOn ? nearestEffort(engine.effort ?? teamEffort ?? 'normal', levels) : null
  // the button: the engine's mark, "<model> · <level>" as in T3 Code ("Opus 5.5 · High")
  const engineLabel = pickerButtonText({ engine: engine.engine, model: engine.model, models, level: effortNow && (engine.engine || engine.effort) ? t(LEVEL_KEY[effortNow]) : null, fallback: t('composer.defaultEngine') })
  void shownModel
  // the text on top and one row under it inside the box (ComposerToolbar: + and the box's choices on the left, the
  // engine, the mic and send on the right), as in the AI apps' boxes (QA TC-1400): every AI chat box on every screen.
  // A phone's private chat had one line (+ · text · mic · send) while a shared one had the two rows, and the line cut
  // its placeholder ("/로 스:"): one box for private, shared and project chats (phone review 12-11; the one stream,
  // PR #1397). A room's box keeps its own phone line (rooms/RoomComposer.tsx)
  // the auto mode pill (AutoModePill): while the team lets this person use it, never in a confidential chat
  const autoOn = !!me?.team?.autoMode && confidential !== true && !group?.comment
  const autoPillNode = autoOn ? <AutoModePill shared={!!sharedUploads && !sharedUploads.solo} visibleTo={sharedUploads?.solo ? sharedUploads.audience : undefined} /> : null
  // with the picker, the permission mode (the server engine's Auto) is in its footer and the button carries a small
  // read-only mark of it, as in T3 Code; without one, only a small "자동" tag in the row while Auto is on (the same
  // switch; docs/decisions/20261209-simple-member-ui.md)
  const pickerFooter = !pick ? undefined : autoPillNode ?? undefined
  const mark = !pick ? null
    : autoPillNode && me?.user?.autoMode === true ? <Zap size={12} aria-hidden className="shrink-0 text-accent" data-testid="auto-mode-mark" /> : null
  const autoPill = !pick && autoOn ? <AutoModePill shared={!!sharedUploads && !sharedUploads.solo} visibleTo={sharedUploads?.solo ? sharedUploads.audience : undefined} tag /> : null

  // attach: the + every message box has (composer/AttachMenu.tsx: its small menu on a computer, the attach sheet on a
  // phone); team files go on by reference
  const attachControls = (
    <AttachMenu
      key={draftId}
      onFiles={(all) => void addFiles(all)}
      computer={computer}
      onTeamFiles={(picked) => void addTeamFiles(picked.map((f) => ({ path: f.path, name: f.name, size: f.size })))}
      teamAttached={new Set(live.filter((f) => f.source === 'team').map((f) => f.attachment?.path ?? f.path!))}
      room={MESSAGE_ATTACHMENTS_MAX - live.length}
      max={MESSAGE_ATTACHMENTS_MAX}
      testId="attach-button"
      filesTestId="file-input"
      round={phone}
      onPicked={() => taRef.current?.focus()}
    />
  )
  // the text's padding (the "#" layer behind it has the same): a line above the text (the AI's question, whose turn it
  // is) leaves less space on top
  // the text on top of the row: on a phone it starts where the round + under it does (composer/ComposerShell.tsx fieldPad)
  const pad = clsx('px-4.5 max-md:px-3 pb-1', answering || hold || note ? 'pt-2' : 'pt-3')

  // the engine picker in the box's row: on a phone the choices as a sheet (a tap outside, Escape or Back closes it),
  // named for what it does and what is chosen ("AI 고르기, 지금: 기본 AI"); on a computer the small list
  const enginePicker = pick && (
    <ModelPicker engines={engines ?? []} models={models} current={engine} onPick={pick} modelsOnly={modelsOnly} billing={billing} efforts={effortLevels}
      teamEffort={teamEffort} defaultEngine={teamEngine} footer={pickerFooter} mark={mark} phone={phone} pill={phone}
      label={engineLabel} name={t('composer.engineNow', { engine: engineLabel })} />
  )

  // under the box: what a request still waits for, or why nothing is sent, as a status line (every width); else the
  // computer's note (the chat's "AI can make mistakes" and who sees it), and on a phone who sees the chat
  const status = held ? blocked : waiting ? waitsFor?.hint : null
  return (
    <ComposerShell
      rootRef={rootRef}
      testId="composer"
      toolsTestId="composer-tools"
      drag={drag}
      dropProps={dropProps}
      aiBand={aiBand}
      secret={{
        held: secret.held,
        onSendAnyway: () => void send(true),
        onEdit: () => {
          secret.release()
          taRef.current?.focus()
        },
      }}
      files={files.length > 0}
      text={text}
      hint={hint}
      heldTestId="composer-text-held"
      voice={voice}
      mic={mic}
      micDisabled={sending}
      top={<>
        <ComposerFileList files={files} onRemove={removeFile} className="px-4 pt-3" />
        {sharedUploads && <SharedUploadLine files={files} audience={sharedUploads.audience} kind={sharedUploads.kind} className="px-4 pt-2" />}
        {/* a shared chat: the one quiet line above the text (the chatter hint) */}
        {group?.above?.(text, () => { setText(''); setBase(''); roomMenu.reset(); mention.reset(); writeDraft(userId, draftId, '') })}
        {!voice.recording && <>
          {skillMenu.menu}
          {roomMenu.list}
          {mention.list}
          {/* answering the AI's open question: the placeholder says so and the card is right above, so no line naming
              the question again (QA TC-ask1-18), and no line about secrets (owner 2026-12-02: the AI types the passwords
              and codes the person gives, like Claude) */}
          {/* a shared chat: someone else's question is being answered (or its card waits for them); the text stays */}
          {(hold || note) && !answering && (
            <p id={`${answeringId}-hold`} role="status" className={clsx('flex items-start gap-1.5 pt-3 text-xs leading-5 break-keep text-muted', phone ? 'px-3' : 'px-5')} data-testid="composer-hold">
              <Hourglass size={13} className="mt-1 shrink-0 text-faint" aria-hidden />
              <span className="min-w-0">{hold ?? note}</span>
            </p>
          )}
          {chosen && !answering && (
            <div className="px-4 pt-3" data-testid="composer-skill">
              <SkillChip title={chosen.title} name={chosen.name} onRemove={() => { setChosen(null); taRef.current?.focus() }} />
            </div>
          )}
        </>}
      </>}
      field={
        <ComposerField
          ref={taRef}
          value={text}
          // the room's mention field (components/TokenTextarea.tsx), one for every token (QA 12-10): "#" rooms and the
          // "@" people and Trina stand out in colour, act as one piece and keep the native box's typing (IME, spell check)
          tokens={{
            tokens: tokenList,
            tokenClass: (k) => (k.kind === 'room' ? ROOM_TOKEN_CLASS : mentionTokenClass()),
            onTextChange: (v) => {
              setText(v)
              // an emptied box forgets its saved draft at once, not one render later (QA 12-10: a cleared "@트리나" came back)
              if (!v.trim()) writeDraft(userId, draftId, '')
              roomMenu.track()
              mention.track()
            },
          }}
          keys={(e) => skillMenu.onKeyDown(e) || roomMenu.onKeyDown(e) || mention.onKeyDown(e)}
          voice={voice}
          onSend={submit}
          pad={pad}
          aria-label={t('composer.label')}
          aria-describedby={!answering && (hold || note) ? `${answeringId}-hold` : undefined}
          {...roomMenu.inputProps}
          {...(mention.open ? mention.inputProps : {})}
          onSelect={() => { roomMenu.inputProps.onSelect(); mention.track() }}
          onClick={() => { roomMenu.inputProps.onClick(); mention.track() }}
          onKeyUp={() => { roomMenu.inputProps.onKeyUp(); mention.track() }}
          onPaste={onPaste}
          placeholder={hint}
          // not disabled: the focus stays in the box while the words are on their way. A free-roam demo whose AI is used
          // up: nothing more to type for the AI (the line under the box says so), what was typed stays
          readOnly={voice.busy || demoOut}
          aria-disabled={demoOut || undefined}
          aria-busy={transcribing || undefined}
          // Korean words stay whole when a line wraps ("@트리나" never splits after "@트리": QA 12-10 at 390)
          className={clsx('[word-break:keep-all]', demoOut && 'cursor-not-allowed text-muted')}
          data-testid="composer-input"
        />
      }
      start={<>{attachControls}{tools}{autoPill}</>}
      end={enginePicker}
      send={answering
        ? { kind: 'answer', can: canSend, sending, onSend: submit, testId: 'send-answer' }
        // a comment goes to the people at once, also while Trina works (no clock)
        : toPeople
          ? { kind: 'send', now: true, can: canSend, sending, onSend: submit, testId: 'send' }
        : running || later
          ? { kind: 'later', can: canSend, onSend: submit, testId: 'send-later' }
          : { kind: 'send', can: canSend, sending, onSend: submit, testId: 'send' }}
      stop={running ? { onStop: stop, onError: (e) => setError(errorText(e, locale, t('error.network'))), testId: 'stop' } : null}
      footer={!status && (footer || who) ? <>{footer}{footer && who ? ' ' : null}{who}</> : null}
      below={held && blockedAction ? (
        <div ref={heldLine as Ref<HTMLDivElement>} role="status" className="mt-2 flex flex-wrap items-center justify-center gap-x-3 gap-y-2 rounded-lg border border-accent/40 bg-accent-soft px-3 py-2.5 text-center" data-testid="composer-blocked">
          <p className="text-sm font-medium break-keep text-ink">{status}</p>
          {blockedAction}
        </div>
      ) : status ? (
        <p ref={held ? (heldLine as Ref<HTMLParagraphElement>) : undefined} role="status" className="px-2 pt-1.5 text-center text-micro break-keep text-muted" data-testid={held ? 'composer-blocked' : 'composer-waits'}>{status}</p>
      ) : phone && who ? (
        // with the keyboard up a chat only I see ("나만 봐요") gives the room to the box; a shared one keeps saying who
        // reads what I type (docs/DECISIONS.md "Who sees it, always")
        <p className={clsx('px-2 pt-1.5 text-center text-micro break-keep text-faint', !sharedUploads && 'in-[.keyboard-open]:hidden')} data-testid="composer-phone-footer">{who}</p>
      ) : null}
      notices={{
        prefix: 'composer',
        demoOut,
        limit: error && error === limitText && !demoOut ? error : null,
        error: error && error !== limitText ? error : null,
        unsent,
        onRetry: submit,
        canRetry: canSend,
      }}
    />
  )
}

/** Focus the box with the caret after its text (and the end in view): text put there for the person is added to, never
 * typed or pasted in front of. */
export function focusAtEnd(ta: HTMLTextAreaElement | null) {
  if (!ta) return
  ta.focus()
  const end = ta.value.length
  ta.setSelectionRange(end, end)
  ta.scrollTop = ta.scrollHeight
}
