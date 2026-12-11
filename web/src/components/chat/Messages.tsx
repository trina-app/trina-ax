// One message of the visible branch. User messages: bubble, attachments (image thumbnails), edit, "‹ 2/3 ›",
// "sending" / "not sent [send again]". Answers: steps, queue position, Markdown, artifact cards, ask_user cards,
// file summary, end state (error / stopped / paused at the per-answer limit with "continue"), the note that a long
// conversation reached the AI only in part, the files the AI looked at ("참고한 파일"), copy, "대화방에 보내기" (a finished
// answer to a room: ShareToRoom.tsx; in a room's side chat one click to the room or the asked message's thread:
// rooms/SendHere.tsx), regenerate, branch switch. A side chat's question shows without the thread its quote names
// (shared rooms.ts hideThreadRef), in copy and edit too (an edit keeps it while the quote's header stays).
// Like Claude: an answer is plain text in the column, with no picture beside it; its actions stay under the newest
// answer and show on older ones when the pointer or focus is on them. A touch screen has no hover: there a long press on
// a message opens its actions as one sheet, the same sheet as every message's (components/messages/MessageActions.tsx);
// on a phone the row stays under the newest answer only, the others are hidden from sight only (screen readers and a
// keyboard still reach them), and the branch switch ("‹ 1 / 2 ›") always shows. A tap shows nothing.
// A file sent with a message is a small card above the bubble: its name, its type and its size; a picture is its
// thumbnail, which opens the image viewer (components/ImageViewer.tsx), with the chat's other pictures by ← →.
// A shared project chat (docs/DECISIONS.md "Shared project chats"): every question, mine too, has its sender's picture
// and name above it, and edit, regenerate and "대화방에 보내기" are only on what I asked myself. An answer hidden from me
// there (Message.withheld: it used something I cannot open, and I did not see the chat then) is one faint line in its
// place, the rooms' words ("볼 수 없는 자료를 참고한 답이라 가려졌어요"), with only its branch switch.
import { tileUpdated, updatedLine } from '../../lib/chatFileVersions'
import { useTeamPlace } from '../../lib/teamPlace'
import clsx from 'clsx'
import { AlertTriangle, Check, ChevronDown, ChevronLeft, ChevronRight, CirclePause, EllipsisVertical, History, Info, Loader2, MessagesSquare, Paperclip, Play, Shapes, Square } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { DECK_ARTIFACT_KEY, PROMO_ARTIFACT_KEY, answerEndsInFailure, chatErrorReason, ERROR_MESSAGES, hideThreadRef, isDefaultErrorMessage, sideQuoteOf, skillLabel, type Attachment, type CommentSummary, type EngineId, type ReplyQuote, type SideQuote, type UserRef } from '@mycel/shared/api'
import { chatFileUrl, fileUrl, startDownload, thumbnailUrl } from '../../lib/api'
import { answerHtml } from '../LazyMarkdown'
import { formAnswers } from '../../lib/skillForm'
import { skillByName, splitCommand, useSkillList } from '../../lib/skillTitles'
import { useAutoGrow } from '../../lib/autoGrow'
import { formatNumber, formatResetDay, formatResetTime, formatSize } from '../../lib/format'
import { openArtifact, useSidePanel } from '../../lib/sidePanel'
import { openMessageFile } from '../../lib/messageFiles'
import { TEAM_FILE_DRAG_TYPE } from '../../lib/teamAttach'
import { useChatArtifacts } from '../../lib/useArtifacts'
import { artifactDocSteps, useChatArtifactDocs } from '../../lib/useChatArtifactDocs'
import { ArtifactDocCards } from './ArtifactDocCard'
import { useLocale, useT } from '../../i18n'
import { useChats, useProviderBusy, useQueueHeld, useQueuePosition } from '../../store/chats'
import { useMessageBuild } from '../../store/deckBuilds'
import { readsForDeck } from '../../lib/deckProgress'
import { useAiAccess } from '../../store/aiAccess'
import { canChooseEngine, useMe } from '../../store/session'
import { demoAnswerText } from '../../lib/freeRoam'
import { useFreeRoam } from '../../store/demo'
import { meGuest } from '../../lib/guests'
import { useEngines } from '../../store/engines'
import { toast } from '../../store/ui'
import { useAvatarOf, useNameOf, usePeopleList } from '../../store/people'
import type { ViewMessage } from '../../store/thread'
import { StepShownImages, stepImages } from '../../lib/stepImages'
import { TYPE_LABEL } from '../artifactLabels'
import { Avatar } from '../Avatar'
import { Markdown } from '../LazyMarkdown'
import AiAccessButton from './AiAccessButton'
import NotReadyButton from './NotReadyButton'
import { isNoAiReason } from '../../lib/aiAccess'
import { adminPath, chatErrorText, usageLimitOf, usageLimitText } from '../../lib/chatErrors'
import { Button, IconButton, inputCls, useMediaQuery } from '../ui'
import AskCard, { BatchCard } from './AskCard'
import { gathers, groupCards, groupKey, showsAsBatch } from '../../lib/cardBatch'
import TodoCard, { todoStepOf } from './TodoCard'
import ShareCard from './ShareCard'
import TeamFolderCard from './TeamFolderCard'
import MyFoldersCard from './MyFoldersCard'
import PostedCard from './PostedCard'
import ScheduledCard from './ScheduledCard'
import ConnectCard from './ConnectCard'
import { SecretWarning, useSecretHold } from './SecretWarning'
import SuggestSkillDialog from '../SuggestSkillDialog'
import ProblemReportSheet, { type ReportedAnswer } from '../ProblemReportSheet'
import ShareToRoom from './ShareToRoom'
import { openSendToSlack, useSlackLinked } from '../SendToSlack'
import { isProjectRoom, mentionClass } from '../../lib/rooms'
import { mentionsRoomId } from '../../lib/roomNames'
import { AI_CALL_NAMES } from '@mycel/shared'
import { PersonButton } from '../PersonCard'
import { chatMentionTokens } from './ChatMentionMenu'
import { useRooms } from '../../store/rooms'
import { roomsHiddenFor } from '../../lib/teamChat'
import { SendHere, SendHereNote, type SentHere } from '../rooms/SendHere'
import { ActionIcon, MessageActions, MessageActionSheet, useMessagePress, type MessageAction } from '../messages/MessageActions'
import { keepThreadRef, shownQuestion, type SendTarget } from '../../lib/sideChatSend'
import FileSummary from './FileSummary'
import SourcesList from './SourcesList'
import { StepFixes } from './StepFix'
import Steps, { StepMemoryOwn, StepPostView, stepsGotPast, stepsTriedAgain } from './Steps'
import { AnswerUndo, AnswerUndoContext, undoableSteps, useRestoredTrash } from './stepUndo'
import { answerFlow, type FlowItem } from '../../lib/answerFlow'
import DeckProgress from './DeckProgress'
import { SkillChip } from './SkillChip'
import { copyRoomIds, WithRoomNames } from '../RoomNames'
import { fromWire, toWire } from '../../lib/roomRefs'
import { ENGINE_LABEL, EngineOptions, type EnginePick } from './EngineMenu'
import { EngineSheet } from './EngineSheet'
import { usePopoverFit } from '../../lib/popoverFit'
import { Tooltip } from '../Tooltip'
import { useViewerItem } from '../ImageViewer'
import { attachmentItem, chatFileItem } from '../../lib/imageViewer'
import { itemImage, teamFileLink } from '../../lib/fileMenu'
import { useFileMenu } from '../FileMenu'
import { ThreadLine } from '../ThreadLine'
import { capBlankLines } from '../../lib/blankLines'
import { QuoteBlock } from './GroupChat'
import { CommentLine } from './Comments'
import { messageRowClass, WORDS } from '../rooms/MessageRun'
import { aiName } from '../../lib/tabs'
import { SendUploadChips } from './SendUploadChips'

/** One tile per file in an answer (QA rerun E: the same file showed as three identical tiles when the AI attached it
 * again, once per change): the same attachment id, or a tile that would look the same (name, size and kind), once, the
 * last one kept (the newest). A chat file has no path, so two versions of the same name and size are one tile too. */
export function uniqueTiles<A extends { id: string; name: string; size: number; kind: string }>(list: readonly A[]): A[] {
  const key = (a: A) => `${a.name}\u0000${a.size}\u0000${a.kind}`
  const lastId = new Map<string, number>()
  const lastLook = new Map<string, number>()
  list.forEach((a, i) => { lastId.set(a.id, i); lastLook.set(key(a), i) })
  return list.filter((a, i) => lastId.get(a.id) === i && lastLook.get(key(a)) === i)
}

export { ENGINE_LABEL }

/** a message's actions on a screen with a mouse: shown while the pointer or focus is on the message */
const ON_HOVER = 'transition [@media(hover:hover)]:opacity-0 group-focus-within:opacity-100 group-hover:opacity-100'
/** a message's actions on a phone (a touch screen under 768px), where its long press opens them as a sheet: out of sight
 * and out of the way of the finger (not an invisible button that takes the touch), but still read by a screen reader and
 * shown once a keyboard's focus is in them */
export const IN_SHEET = 'max-md:pointer-coarse:not-focus-within:sr-only'

/** "notes.txt" -> "TXT": the file's type on its card (none for a name without one) */
const typeOf = (name: string) => {
  const dot = name.lastIndexOf('.')
  const ext = dot > 0 ? name.slice(dot + 1) : ''
  return ext && ext.length <= 5 ? ext.toUpperCase() : ''
}

/** The failed answers whose words send a member to an admin (no AI, the AI not ready; the monthly limit is the error
 * code budget_exceeded): a guest reads "ask the person who invited you" instead (lib/guests.ts). */
// (a guest with their own sign-in reads the member's "connect your own" for the no-AI ones, with its button)
// guest_no_ai: the server never lets this guest's turn start here (their AI choice cannot answer on this team); it reads
// the same, as a known state: a calm notice and no Try again (QA TC-7050)
const GUEST_ASKS: ReadonlySet<string> = new Set(['no_credential', 'credential_unusable', 'engine_missing', 'guest_no_ai'])

export function BranchNav({ m, onSelect, disabled }: { m: ViewMessage; onSelect: (id: string) => void; disabled?: boolean }) {
  const t = useT()
  const { index, count, siblingIds } = m.branch
  if (count < 2) return null
  return (
    <span className="inline-flex items-center text-xs text-faint" data-testid="branch-nav">
      <IconButton label={t('chat.prevBranch')} disabled={disabled || index === 0} onClick={() => onSelect(siblingIds[index - 1]!)}>
        <ChevronLeft size={14} />
      </IconButton>
      <span className="whitespace-nowrap tabular-nums" data-testid="branch-label">
        {index + 1} / {count}
      </span>
      <IconButton label={t('chat.nextBranch')} disabled={disabled || index >= count - 1} onClick={() => onSelect(siblingIds[index + 1]!)}>
        <ChevronRight size={14} />
      </IconButton>
    </span>
  )
}

/** `chatId`: the chat the message is in (a file kept with a chat shared with people opens through it) */
export function AttachmentView({ a, align = 'end', chatId }: { a: Attachment; align?: 'start' | 'end'; chatId?: string }) {
  const t = useT()
  const locale = useLocale()
  const place = useTeamPlace()
  const [thumbFailed, setThumbFailed] = useState(false)
  // the soft box holds the place while the thumbnail loads; then a picture with transparency sits on the page itself
  const [thumbLoaded, setThumbLoaded] = useState(false)
  const team = a.source === 'team'
  // a file from the computer kept with a chat shared with people: read through the chat, no team path (no link)
  const kept = a.source === 'chat' && !!chatId
  const item = (meta?: Parameters<typeof attachmentItem>[1]) => (kept ? chatFileItem(chatId!, a, meta) : attachmentItem(a, meta))
  // a picture opens the image viewer (the chat's other pictures by ← →), any other file the side panel
  const picture = a.kind === 'image' && !thumbFailed && !(team && a.unavailable)
  const viewer = useViewerItem(picture ? (meta) => item(meta) : null)
  // its right-click menu (components/FileMenu.tsx): 이미지 복사 (a picture), 링크 복사 (the team file), 내려받기; none
  // for a file that is gone. No 트리나에게 묻기: this chat is the place to ask
  const fileMenu = useFileMenu(team && a.unavailable ? null : kept
    ? { name: a.name, image: picture ? itemImage(item()) : null, download: () => startDownload(chatFileUrl(chatId!, a.id, { download: '1' }), a.name) }
    : { name: a.name, image: picture ? itemImage(attachmentItem(a)) : null, link: teamFileLink(a.path), teamFile: a.path, download: () => startDownload(fileUrl(a.path), a.name) })
  // a team file that was deleted or that the person can no longer open: the server sent nothing about it
  if (team && a.unavailable)
    return (
      <span className={clsx('inline-flex max-w-[80%] items-center gap-2 rounded-xl border border-dashed border-line px-3 py-2 text-sm text-faint', align === 'end' && 'self-end')} data-testid="attachment-unavailable">
        {t('attach.unavailable')}
      </span>
    )
  if (picture)
    return (
      // the same box as a file card, so a tiny or a large image keeps the row even; the image fills it (cropped)
      <>
      <Tooltip label={t('common.previewNamed', { name: a.name })}>
        <button type="button" ref={viewer.ref} onClick={(e) => !fileMenu.guard(e) && viewer.open()} {...fileMenu.bind} className={clsx('h-24 w-36 max-w-full shrink-0 overflow-hidden rounded-xl border border-line sm:w-44 pointer-coarse:[-webkit-touch-callout:none]', align === 'end' && 'self-end')} aria-label={t('common.previewNamed', { name: a.name })} data-testid="attachment-image">
          <img src={thumbnailUrl(a.id)} alt={a.name} loading="lazy" onLoad={() => setThumbLoaded(true)} onError={() => setThumbFailed(true)} className={clsx('block h-full w-full object-cover', !thumbLoaded && 'bg-subtle')} />
        </button>
      </Tooltip>
      {fileMenu.menu}
      </>
    )
  const ext = typeOf(a.name)
  const updated = kept ? tileUpdated(a) : null
  const body = (
    <>
      <span className="line-clamp-2 font-medium [overflow-wrap:anywhere]">{a.name}</span>
      {team && <span className="sr-only">{t('composer.teamFile', { path: place(a.path) })}</span>}
      <span className="mt-auto flex flex-wrap items-center gap-x-1.5 gap-y-0.5 pt-2 text-micro text-faint">
        {ext && <span className="rounded border border-line px-1 leading-4 font-medium text-muted">{ext}</span>}
        {formatSize(a.size, locale)}
        {team && a.changed && <span className="text-warn">{t('attach.changed')}</span>}
        {team && a.moved && !a.changed && <span>{t('attach.moved')}</span>}
        {/* a chat's file changed since it was sent (a new version): who, and when */}
        {/* wraps rather than cutting the name ("Trina for Q…": QA TC-6952) */}
        {updated && <span className="basis-full [overflow-wrap:anywhere]" title={updatedLine(t, locale, updated)} data-testid="attachment-updated">{updatedLine(t, locale, updated)}</span>}
      </span>
    </>
  )
  const cls = clsx('flex min-h-24 w-36 max-w-full flex-col rounded-xl border p-3 text-sm sm:w-44', team ? 'border-accent/30 bg-accent-soft' : 'border-line bg-surface')
  // a team file can be dragged from the message into the message box again
  const drag = team
    ? {
        draggable: true,
        onDragStart: (e: React.DragEvent) => {
          e.dataTransfer.setData(TEAM_FILE_DRAG_TYPE, a.path)
          e.dataTransfer.setData('text/plain', a.path)
          e.dataTransfer.effectAllowed = 'copy'
        },
      }
    : {}
  // every attachment opens the file panel; a format without a viewer shows the notice and a download button there
  return (
    <>
      <button type="button" className={clsx(cls, 'text-left hover:bg-hover')} onClick={(e) => !fileMenu.guard(e) && openMessageFile(kept ? { source: 'chat', chatId: chatId!, fileId: a.id, name: a.name } : { source: 'team', path: a.path, name: a.name })} title={team ? t('composer.teamFile', { path: a.path }) : t('common.preview')} data-source={a.source ?? 'upload'} {...drag} {...fileMenu.bind}>
        {body}
      </button>
      {fileMenu.menu}
    </>
  )
}

/** A group chat's question: its "@" people and "@Trina" in the same orange as a room's message (QA 12-10 item 9) */
export interface TextMarks { mentioned: { id: string; name: string }[]; meId: string }
function MarkedText({ text, marks }: { text: string; marks: TextMarks }) {
  const t = useT()
  const names = [...new Set([aiName(t), ...AI_CALL_NAMES])].map((name) => ({ name, kind: 'ai' as const }))
  const tokens = chatMentionTokens(text, [...names, ...marks.mentioned.map((p) => ({ name: p.name, kind: 'person' as const }))])
  const out: ReactNode[] = []
  let at = 0
  for (const k of tokens) {
    if (k.start > at) out.push(text.slice(at, k.start))
    const word = text.slice(k.start, k.end)
    const person = k.kind === 'person' ? marks.mentioned.find((p) => `@${p.name}`.toLocaleLowerCase() === word.toLocaleLowerCase()) : undefined
    out.push(person
      ? <PersonButton key={k.start} user={{ id: person.id, name: '' }} look="mention" className={clsx(mentionClass(person.id === marks.meId))} testId="message-mention">{word}</PersonButton>
      : <span key={k.start} className={clsx(mentionClass())} data-testid="message-mention" data-ai="">{word}</span>)
    at = k.end
  }
  if (at < text.length) out.push(text.slice(at))
  return <>{out}</>
}

/** A question as the person reads it: one that runs a skill shows the skill by its title as a chip ("할 일 정리") and
 * then the rest of the question, in place of "/meeting-tasks …" (the command is what was sent and what runs; copy and
 * edit keep it). A command no skill of the person's has stays as it was typed. In a room's side chat (`quotes`; also
 * opened as a full chat) a question about a message or a file (shared rooms.ts sideQuoteOf) shows that as a quote on top,
 * as the side chat's box showed it before it went (who, when, its lines; a file by its name; the thread that was open
 * beside the chat as "Thread · who · when"), never its Markdown or the thread it names; the question below it. Folded (`clamp`, a long question) the quote shows its first 3 lines and 전체
 * 보기 opens it too. Other chats show a quote typed by hand as it was typed. */
export function UserText({ content: sent, clamp, quotes = false, marks }: { content: string; clamp: boolean; quotes?: boolean; marks?: TextMarks }) {
  const quote = quotes ? sideQuoteOf(sent) : null
  const content = quote ? quote.question : hideThreadRef(sent)
  const cmd = splitCommand(content)
  const items = useSkillList(!!cmd)
  const skill = cmd && items ? skillByName(items, cmd.name) : null
  // "#" rooms the person picked (#[마케팅](room:<id>)) show as chips by their titles; a room named by its id alone (a
  // scheduled run's question is its instruction, "… room_id <id>") by its name for a viewer in it (components/RoomNames.tsx)
  const text = !cmd || !skill ? (
    content && <div className={clsx('whitespace-pre-wrap [overflow-wrap:anywhere]', clamp && 'line-clamp-[12]')} onCopy={copyRoomIds}>{marks && !mentionsRoomId(content) ? <MarkedText text={capBlankLines(content)} marks={marks} /> : <WithRoomNames text={capBlankLines(content)} tokenTitles />}</div>
  ) : (
    <div data-testid="user-text-skill">
      <SkillChip title={skillLabel(skill)} name={skill.name} />
      {cmd.rest.trim() && <div className={clsx('mt-1 whitespace-pre-wrap [overflow-wrap:anywhere]', clamp && 'line-clamp-[12]')} onCopy={copyRoomIds}><WithRoomNames text={capBlankLines(cmd.rest)} tokenTitles /></div>}
    </div>
  )
  if (!quote) return text
  return (
    <>
      <SideQuoteBlock quote={quote} clamp={clamp} />
      {text}
    </>
  )
}

/** The room's message or file a side chat question is about, as a quote at the top of the bubble; `clamp`: its first 3
 * lines (the message is folded: 전체 보기 shows the rest) */
function SideQuoteBlock({ quote, clamp }: { quote: SideQuote; clamp: boolean }) {
  const t = useT()
  return (
    <blockquote className="mb-1.5 border-l-2 border-line-strong pl-2 text-xs leading-5" data-testid="user-quote">
      {quote.kind === 'file' ? (
        <p className="flex min-w-0 items-center gap-1 text-muted" data-testid="user-quote-file">
          <Paperclip size={12} aria-hidden className="shrink-0" />
          <span className="truncate">{quote.name}</span>
        </p>
      ) : quote.kind === 'thread' ? (
        <p className="flex min-w-0 items-center gap-1 text-muted" data-testid="user-quote-thread">
          <MessagesSquare size={12} aria-hidden className="shrink-0" />
          <span className="truncate"><span className="font-medium text-ink">{t('rooms.thread')}</span>{quote.author && ` · ${quote.author}`}{quote.at && <span className="text-faint"> · {quote.at}</span>}</span>
        </p>
      ) : (
        <>
          <p className="font-medium text-ink" data-testid="user-quote-head">
            {quote.author} <span className="font-normal text-faint">{quote.at}</span>
          </p>
          <p className={clsx('break-words whitespace-pre-wrap text-muted', clamp && 'line-clamp-3')} data-testid="user-quote-text">{quote.text}</p>
        </>
      )}
    </blockquote>
  )
}

/** A form run (a skill's form sent its answers: "/card-news" and "어디에 올릴까요: 인스타그램"), or null: the skill's
 * chip and the answers. The person picked them, they did not write them, so they are not shown as a message they
 * typed (docs/DECISIONS.md "W3"). */
function useFormRun(content: string) {
  const cmd = splitCommand(content)
  const items = useSkillList(!!cmd)
  const skill = cmd && items ? skillByName(items, cmd.name) : null
  const answers = cmd && skill ? formAnswers(cmd.rest, skill.inputs) : null
  return skill && answers ? { skill, answers } : null
}

/** Answers this long or longer (as one line), or with a value of several lines, fold under "전체 보기". */
export const FORM_RUN_FOLD_CHARS = 140

/** The skill as a chip, the answers as one quiet line under it ("인스타그램 · 신제품 출시"; each answer's label is its
 * tooltip and is read out), right-aligned like the person's messages, with no bubble. Short answers show in full; long
 * ones (or a value of several lines) show two lines and "전체 보기", which lists every answer under its label as it was
 * sent ("접기" folds them again). */
export function FormRun({ run, sending = false }: { run: NonNullable<ReturnType<typeof useFormRun>>; sending?: boolean }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const line = run.answers.map((a) => a.value.replace(/\s+/g, ' ')).join(' · ')
  const long = line.length >= FORM_RUN_FOLD_CHARS || run.answers.some((a) => a.value.includes('\n'))
  return (
    <div className={clsx('flex max-w-[85%] min-w-0 flex-col items-end gap-1 sm:max-w-[80%]', sending && 'opacity-70')} data-testid="user-form-run">
      <SkillChip title={skillLabel(run.skill)} name={run.skill.name} />
      {open ? (
        <dl className="space-y-1 text-right text-xs leading-5 [overflow-wrap:anywhere]" data-testid="user-form-answers" data-open="true">
          {run.answers.map((a, i) => (
            <div key={i}>
              <dt className="text-faint">{a.label}</dt>
              <dd className="whitespace-pre-wrap text-muted">{a.value}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className={clsx('text-right text-xs leading-5 text-muted [overflow-wrap:anywhere]', long && 'line-clamp-2')} data-testid="user-form-answers">
          {run.answers.map((a, i) => (
            <span key={i} title={a.label}>
              {i > 0 && <span aria-hidden> · </span>}
              <span className="sr-only">{a.label}: </span>
              {a.value.replace(/\s+/g, ' ')}
            </span>
          ))}
        </p>
      )}
      {long && (
        <button type="button" onClick={() => setOpen((v) => !v)} className="text-xs font-medium text-muted hover:text-ink" aria-expanded={open} data-testid="user-form-answers-toggle">
          {open ? t('chat.showLess') : t('chat.showAll')}
        </button>
      )}
    </div>
  )
}

/** Who asked, above a question of a shared chat: one quiet line on the right like the bubble, their name as it is (no
 * "님" added, and mine is my name, not "나": a screenshot passed around still says who asked) and their picture at the
 * edge. The picture is the people directory's (as in rooms; every role may read it), read here once a shared chat
 * shows; without a photo, or while the directory is not there, the letter. It is decorative: a screen reader reads the
 * name once, then the question. A question without an author (the server sends none only for a message with no author
 * id) gets an empty tile and "알 수 없는 사용자", so it never reads as the previous person's or as mine. */
export function MessageAuthor({ author }: { author: UserRef | null }) {
  const t = useT()
  const me = useMe()
  usePeopleList()
  const listed = useAvatarOf(author)
  const nameOf = useNameOf()
  // the name as it is now (a rename shows at once, as in rooms); my own photo from /api/me while the directory has none
  // for me (not read yet, or it failed)
  const user = listed && { ...listed, name: nameOf(listed) ?? listed.name, avatarVersion: listed.avatarVersion ?? (listed.id === me?.user.id ? me.user.avatarVersion : undefined) }
  return (
    <div className="-mb-1 flex max-w-[85%] min-w-0 items-center gap-1.5 sm:max-w-[80%]" data-testid="message-author-row">
      <span className="min-w-0 truncate text-xs font-medium text-muted" data-testid="message-author">
        {user ? user.name : t('rooms.goneUser')}
      </span>
      {user ? <Avatar user={user} size={20} /> : <span aria-hidden className="size-5 shrink-0 rounded-full bg-hover" data-testid="message-author-unknown" />}
    </div>
  )
}

/** The line's words: the same choice on several cards once with their count ("2개 모두 열기 선택함"), different choices
 * each once ("열기 (2) · 열지 않기 선택함"), Skip as such; a shared chat's hidden labels only "답함". */
export function cardAnswerWords(c: NonNullable<ViewMessage['cardAnswer']>, t: ReturnType<typeof useT>): string {
  if (c.hidden) return t('chat.cardAnswered')
  const picked = c.choices.filter((x): x is string => x !== null)
  const skipped = picked.length < c.choices.length
  const counts = new Map<string, number>()
  for (const x of picked) counts.set(x, (counts.get(x) ?? 0) + 1)
  const only = counts.size === 1 ? [...counts][0]! : null
  const chose = !picked.length ? ''
    : only && only[1] > 1 && !skipped ? t('chat.cardAnswerAll', { choice: only[0], count: only[1] })
    : t('chat.cardAnswer', { choices: [...counts].map(([x, n]) => (n > 1 ? `${x} (${n})` : x)).join(' · ') })
  return [chose, skipped ? t('chat.cardSkipped') : ''].filter(Boolean).join(' · ')
}

/** A message that only answers the AI's cards (Message.cardAnswer: their buttons, not typed): one quiet line under the
 * answer that asked, in the AI's column, never a bubble of the person's words. The cards' text is not repeated; a shared
 * chat names who chose (their name as it is, as MessageAuthor). No edit or copy: there is nothing they wrote. */
function CardAnswerLine({ m, showAuthor, busy, onSelectBranch }: { m: ViewMessage & { cardAnswer: NonNullable<ViewMessage['cardAnswer']> }; showAuthor: boolean; busy: boolean; onSelectBranch: (id: string) => void }) {
  const t = useT()
  const nameOf = useNameOf()
  const words = cardAnswerWords(m.cardAnswer, t)
  const who = showAuthor ? (m.author ? nameOf(m.author) ?? m.author.name : t('rooms.goneUser')) : null
  return (
    <div className="-mt-3 flex min-w-0 items-start gap-1.5 text-xs leading-5 text-muted" data-testid="card-answer" data-message-id={m.id}>
      <Check size={13} className="mt-1 shrink-0 text-faint" aria-hidden />
      <span className="min-w-0 break-words [overflow-wrap:anywhere]">
        {who && <span className="font-medium" data-testid="card-answer-author">{who} · </span>}
        {words}
      </span>
      {m.branch.count > 1 && <BranchNav m={m} onSelect={onSelectBranch} disabled={busy} />}
    </div>
  )
}

/** `showAuthor`: a shared chat, every question shows who asked (MessageAuthor); `canEdit` false: not mine to edit (a
 * shared chat); `sideChat`: a room's side chat, whose questions may quote a room message or file (UserText). `group`: a
 * shared chat drawn as a group chat (docs/decisions/20261210-shared-chat-group-chat.md): mine on the right, someone
 * else's on the left under their face and name, each with the ✦ tag of a message to Trina; `onReply` (답장) and
 * `onJump` (a tap on its quote) */
export function UserMessage(props: { m: ViewMessage; chatId: string; busy: boolean; onEdit: (m: ViewMessage, text: string) => void; onSelectBranch: (id: string) => void; showAuthor?: boolean; canEdit?: boolean; sideChat?: boolean; group?: { mine: boolean }; onReply?: (m: ViewMessage) => void; onJump?: (q: ReplyQuote) => void }) {
  const { m } = props
  if (m.cardAnswer && !m.local) return <CardAnswerLine m={m as ViewMessage & { cardAnswer: NonNullable<ViewMessage['cardAnswer']> }} showAuthor={!!props.showAuthor} busy={props.busy} onSelectBranch={props.onSelectBranch} />
  if (m.resumed && !m.local) return <ResumedLine m={m} busy={props.busy} onSelectBranch={props.onSelectBranch} />
  return <WrittenMessage {...props} />
}

/** The continue the server sent after a restart cut the answer above off (Message.resumed; docs/decisions/
 * 20261210-answers-survive-updates.md): one quiet line under that answer, never a bubble of the person's words. */
function ResumedLine({ m, busy, onSelectBranch }: { m: ViewMessage; busy: boolean; onSelectBranch: (id: string) => void }) {
  const t = useT()
  return (
    <div className="-mt-3 flex min-w-0 items-start gap-1.5 text-xs leading-5 text-muted" data-testid="resumed-line" data-message-id={m.id} data-cause={m.resumed}>
      <Play size={12} className="mt-1 shrink-0 text-faint" aria-hidden />
      <span className="min-w-0 break-words">{t(m.resumed === 'update' ? 'chat.resumed.update' : 'chat.resumed.restart')}</span>
      {m.branch.count > 1 && <BranchNav m={m} onSelect={onSelectBranch} disabled={busy} />}
    </div>
  )
}

function WrittenMessage({ m, chatId, busy, onEdit, onSelectBranch, showAuthor = false, canEdit = true, sideChat = false, group, onReply, onJump }: Parameters<typeof UserMessage>[0]) {
  const t = useT()
  // a group chat's question: the people it mentions by their names now (orange, as a room's message), and me
  const nameOf = useNameOf()
  const meIdOf = useMe()?.user.id ?? ''
  const [editing, setEditing] = useState(false)
  // the box shows a "#" room token as "#<title>"; what is sent again keeps its room (lib/roomRefs.ts); a side chat's
  // quote shows without its thread, which goes back on while the quote's header line stays (lib/sideChatSend.ts); a
  // thread line (the box's "Looking at this thread" chip put it there) is not shown at all and stays on an edit
  const shown = shownQuestion(m.content, sideChat)
  const [draft, setDraft] = useState(() => fromWire(shown).text)
  /** the edited text looks like a key: it waits for "Send anyway" (SecretWarning) */
  const secret = useSecretHold(draft)
  const editRef = useRef<HTMLTextAreaElement>(null)
  // the edit field grows with its text (no line cut off), then scrolls (lib/autoGrow.ts)
  useAutoGrow(editRef, [draft, editing])
  const sendEdit = () => {
    setEditing(false)
    onEdit(m, keepThreadRef(toWire(draft, fromWire(shown).picked), m.content, sideChat))
  }
  const resend = useChats((s) => s.resend)
  const discard = useChats((s) => s.discardLocal)
  // sent while its files were still uploading (docs/decisions/20261210-send-while-uploading.md): their chips, and what
  // a failed one offers
  const uploads = m.local?.uploads ?? []
  const uploadChips = uploads.length > 0 && (
    <SendUploadChips ids={uploads} align={group ? 'start' : 'end'} onRemove={(id) => void useChats.getState().dropUpload(chatId, m.id, id)} />
  )
  const long = m.content.length > 1200 || m.content.split('\n').length > 18
  const [open, setOpen] = useState(!long)
  const run = useFormRun(m.content)
  // a touch screen: a long press opens the actions as the shared sheet; a phone hides the row (IN_SHEET)
  const press = useMessagePress(!m.local && !editing)
  const startEdit = () => {
    setDraft(fromWire(shown).text)
    setEditing(true)
  }
  // Copy takes only the person's own words: an answer to the AI's cards holds the AI's questions and labels too, and
  // pasted into a new message they would count as typed (server/src/chat/typed-text.ts, Message.ownText)
  const copied = m.ownText !== undefined ? m.ownText : shown
  const actions: MessageAction[] = !m.local && !editing ? [
    ...(onReply ? [{ id: 'reply' as const, label: t('chat.group.reply'), run: () => onReply(m), testId: 'message-reply', menuTestId: 'side-message-reply' }] : []),
    ...(copied ? [{ id: 'copy' as const, label: t('common.copy'), copy: { text: () => copied }, testId: 'user-message-copy', menuTestId: 'side-message-copy' }] : []),
    ...(canEdit ? [{ id: 'edit' as const, label: t('chat.edit'), run: startEdit, testId: 'edit-message', menuTestId: 'side-message-edit' }] : []),
  ] : []
  const branched = m.branch.count > 1
  // someone else's file from their computer that I may not open is left out (the server leaves it out too): never a
  // nameless "0 B" tile (QA TC-2022). A team file I may not open still says "unavailable"
  const shownAttachments = m.attachments.filter((a) => !(a.unavailable && a.source !== 'team'))
  const editForm = (
        <form
          className="w-full max-w-[85%] rounded-2xl border border-field-border bg-surface p-2 has-[textarea:focus]:border-accent has-[textarea:focus]:ring-1 has-[textarea:focus]:ring-accent"
          onSubmit={(e) => {
            e.preventDefault()
            if (!draft.trim() || !secret.pass()) return
            sendEdit()
          }}
        >
          {/* the form draws the field's edge and focus; `!`: inputCls's own focus ring is emitted after ring-0 and would win */}
          <textarea ref={editRef} aria-label={t('chat.editMessage')} className={clsx(inputCls, 'h-auto max-h-[min(24rem,50dvh)] min-h-24 resize-none overflow-y-auto border-0 py-2 focus:ring-0!')} value={draft} onChange={(e) => setDraft(e.target.value)} autoFocus data-testid="edit-input" />
          <p className="px-1 pb-1 text-xs text-faint">{t('chat.editNote')}</p>
          {secret.held && (
            <SecretWarning
              onSendAnyway={() => {
                secret.release()
                sendEdit()
              }}
              onEdit={() => {
                secret.release()
                editRef.current?.focus()
              }}
            />
          )}
          <div className="flex justify-end gap-2">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                secret.release()
                setEditing(false)
              }}
            >
              {t('common.cancel')}
            </Button>
            <Button size="sm" variant="primary" type="submit" disabled={!draft.trim()} data-testid="edit-send">
              {t('chat.send')}
            </Button>
          </div>
        </form>
  )
  // on its way, waiting for the connection or an update, or not sent
  const status = (
    <>
      {m.local?.state === 'sending' && m.local.offline && !m.local.updating ? (
        // no connection (QA 12-03 #38; the rooms' bubble since #971): it goes by itself once the connection is back
        // (store/chats.ts deliver), and Cancel lets it go instead
        <span className={clsx('flex flex-wrap items-center gap-2 text-xs', !group && 'justify-end')} role="status" data-testid="send-waiting-connection">
          <span className="text-muted">{t('rooms.sendWhenOnline')}</span>
          <Button size="sm" variant="ghost" onClick={() => discard(chatId, m.id)} data-testid="send-cancel">
            {t('common.cancel')}
          </Button>
        </span>
      ) : m.local?.state === 'sending' && (
        // while Trina is updating it waits and goes by itself when the server is back (store/chats.ts deliver); files
        // still uploading: it goes once they are up
        <span className="flex items-center gap-1 text-xs text-faint" role="status" data-testid={m.local.updating ? 'send-waiting-update' : uploads.length || m.local.afterUploads ? 'send-waiting-uploads' : undefined}>
          <Loader2 size={12} className="shrink-0 animate-spin" aria-hidden /> {m.local.updating ? t('conn.updatingUnsent') : uploads.length ? t('chat.sendsAfterUpload') : m.local.afterUploads ? t('chat.sendsAfterAbove') : t('chat.sending')}
        </span>
      )}
      {m.local?.state === 'failed' && (
        <span className={clsx('flex flex-wrap items-center gap-2 text-xs', !group && 'justify-end', m.local.limit ? 'text-muted' : 'text-danger')} role={m.local.limit ? 'status' : 'alert'} data-testid="send-failed" data-limit={m.local.limit || undefined}>
          {m.local.limit ? <CirclePause size={13} aria-hidden /> : <AlertTriangle size={13} aria-hidden />} {t('chat.notSent')}
          {m.local.error && <span className={clsx('basis-full', !group && 'text-right')}>{m.local.error}</span>}
          {m.local.uploadFailed ? (
            // a file failed to upload: no turn started; upload it again, or send the message without it
            <>
              <button type="button" className="font-medium underline" onClick={() => void useChats.getState().retryUploads(chatId, m.id)} data-testid="send-upload-retry">
                {t('chat.uploadRetry')}
              </button>
              <button type="button" className="underline" onClick={() => void useChats.getState().sendWithoutFailed(chatId, m.id)} data-testid="send-without-file">
                {t('chat.sendWithoutFile')}
              </button>
            </>
          ) : (
            <button type="button" className="font-medium underline" onClick={() => void resend(chatId, m.id)}>
              {t('chat.sendAgain')}
            </button>
          )}
          <button type="button" className="text-faint underline" onClick={() => discard(chatId, m.id)}>
            {t('common.delete')}
          </button>
        </span>
      )}
    </>
  )
  const marks = group ? { mentioned: (m.mentions ?? []).map((id) => ({ id, name: nameOf({ id, name: '' }) ?? '' })).filter((x) => x.name), meId: meIdOf } : undefined
  if (group)
    // a group chat: a row of the asker's run, as a room's message (components/rooms/MessageRun.tsx; the run above has
    // their face, name and time, and a question to Trina starts no run of its own: the orange "@Trina" says it is for
    // her; docs/decisions/20261210-group-chat-rooms-look.md): its quote, its words with no bubble, its files, the branch
    // switch, and the hover bar 답장 · ⋯ (copy, edit) on a computer; a long press for the same on a touch screen
    return (
      <div className={clsx(messageRowClass(false), press.box)} data-testid="user-message" data-message-id={m.id} data-run-row="" data-selecting={press.selecting ? '' : undefined} data-mine={group.mine ? '' : undefined} {...press.bind}>
        {editing ? <div className="my-1 [&>form]:max-w-none">{editForm}</div> : run ? <FormRun run={run} sending={!!m.local} /> : (
          <div className={clsx('min-w-0', m.local && 'opacity-70')}>
            {m.replyTo && <QuoteBlock q={m.replyTo} onJump={onJump} className="my-1" />}
            {m.content && (
              <div className={clsx('min-w-0 text-reading leading-reading', WORDS)} data-testid="user-text">
                <UserText content={m.content} clamp={!open} quotes={sideChat} marks={marks} />
                {long && (
                  <button type="button" onClick={() => setOpen((v) => !v)} className="mt-1 text-xs font-medium text-muted select-none hover:text-ink">
                    {open ? t('chat.showLess') : t('chat.showAll')}
                  </button>
                )}
              </div>
            )}
          </div>
        )}
        {shownAttachments.length > 0 && (
          <div className="mt-1 flex flex-wrap items-end gap-2">
            {shownAttachments.map((a) => <AttachmentView key={a.id} a={a} align="start" chatId={chatId} />)}
          </div>
        )}
        {uploadChips && <div className="mt-1">{uploadChips}</div>}
        {status}
        {branched && !m.local && !editing && <div className="flex items-center select-none" data-testid="message-actions"><BranchNav m={m} onSelect={onSelectBranch} disabled={busy} /></div>}
        {actions.length > 0 && <MessageActions layout="float" actions={actions} />}
        <MessageActionSheet signal={press.signal} actions={actions.length ? [...actions, { id: 'selectText', label: t('messages.selectText'), run: press.selectText, menuTestId: 'message-select-text' }] : []} testId="side-message-menu" />
      </div>
    )
  return (
    <div className={clsx('group flex min-w-0 flex-col items-end gap-2', press.box)} data-testid="user-message" data-message-id={m.id} data-selecting={press.selecting ? '' : undefined} {...press.bind}>
      {showAuthor && <MessageAuthor author={m.author} />}
      {shownAttachments.length > 0 && (
        <div className="flex max-w-[85%] flex-wrap items-end justify-end gap-2">
          {shownAttachments.map((a) => (
            <AttachmentView key={a.id} a={a} chatId={chatId} />
          ))}
        </div>
      )}
      {uploadChips}
      {editing ? editForm : run ? (
        <FormRun run={run} sending={!!m.local} />
      ) : (
        m.content && (
          <div className={clsx('max-w-[85%] min-w-0 rounded-[1.125rem] bg-bubble px-3.5 py-2.5 text-reading leading-reading sm:max-w-[80%]', m.local && 'opacity-70')} data-testid="user-text">
            {m.replyTo && <QuoteBlock q={m.replyTo} onJump={onJump} className="mb-1.5" />}
            <UserText content={m.content} clamp={!open} quotes={sideChat} marks={marks} />
            {long && (
              <button type="button" onClick={() => setOpen((v) => !v)} className="mt-1 text-xs font-medium text-muted select-none hover:text-ink">
                {open ? t('chat.showLess') : t('chat.showAll')}
              </button>
            )}
          </div>
        )
      )}
      {status}
      {!m.local && !editing && (
        // phones: the branch switch stays in sight; without one the row takes no room until the tap
        <div className={clsx('flex items-center gap-1 select-none', ON_HOVER, !branched && IN_SHEET)} data-testid="message-actions">
          <BranchNav m={m} onSelect={onSelectBranch} disabled={busy} />
          <MessageActions layout="row" actions={actions} className={clsx('flex items-center gap-1 md:contents', IN_SHEET)} testId="message-actions-tap" />
        </div>
      )}
      {/* the long press's sheet (last: the message's own rows come first) */}
      <MessageActionSheet signal={press.signal} actions={actions.length ? [...actions, { id: 'selectText', label: t('messages.selectText'), run: press.selectText, menuTestId: 'message-select-text' }] : []} testId="side-message-menu" />
    </div>
  )
}

/** `className`: the spacing around the cards (default: a gap above, after the answer's text) */
function ArtifactCards({ chatId, messageId, className = 'mt-3', docSteps = 0 }: { chatId: string; messageId: string; className?: string; /** the answer's finished artifact_doc steps (lib/useChatArtifactDocs.ts) */ docSteps?: number }) {
  const t = useT()
  // artifacts made from templates (Drive files) the answer made or changed: their own cards, which open /a/<id>
  const docs = useChatArtifactDocs(chatId, messageId, docSteps)
  const groups = useChatArtifacts(chatId)
  const live = useChats((s) => s.liveArtifacts[chatId])
  const panel = useSidePanel()
  const cards = useMemo(() => {
    const out = new Map<string, { key: string; title: string | null; type: keyof typeof TYPE_LABEL; version: number | null; writing: boolean }>()
    for (const g of groups ?? []) {
      const here = g.versions.filter((v) => v.messageId === messageId)
      const latest = here.sort((a, b) => b.version - a.version)[0]
      if (latest) out.set(g.key, { key: g.key, title: latest.title, type: latest.type, version: latest.version, writing: false })
    }
    for (const a of Object.values(live ?? {})) {
      if (a.messageId !== messageId) continue
      if (a.status === 'writing') out.set(a.key, { key: a.key, title: a.title, type: a.type, version: out.get(a.key)?.version ?? null, writing: true })
      else if (!out.has(a.key)) out.set(a.key, { key: a.key, title: a.title, type: a.type, version: a.version, writing: false })
    }
    return [...out.values()]
  }, [groups, live, messageId])
  if (!cards.length && !docs.length) return null
  return (
    <div className={clsx('flex flex-col gap-2', className)} data-testid="artifact-cards">
      <ArtifactDocCards docs={docs} />
      {cards.map((a) => {
        const open = panel?.kind === 'artifact' && panel.artifactKey === a.key && panel.chatId === chatId
        return (
          <button
            key={a.key}
            type="button"
            onClick={() => openArtifact(chatId, a.key)}
            data-testid="artifact-card"
            data-state={a.writing ? 'writing' : 'done'}
            className={clsx('flex max-w-md items-center gap-3 rounded-xl border bg-surface px-3 py-2.5 text-left shadow-sm transition hover:bg-hover', open ? 'border-accent' : 'border-line')}
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent-text">{a.writing ? <Loader2 size={18} className="animate-spin" aria-hidden /> : <Shapes size={18} aria-hidden />}</span>
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium">{a.title || a.key}</span>
              <span className="block text-xs text-muted">
                {/* a promo video (docs/DECISIONS.md "V") is a video to people and an intro deck ("D2") a deck, whatever
                    page shows it */}
                {a.key === PROMO_ARTIFACT_KEY ? t('promo.kind') : a.key === DECK_ARTIFACT_KEY ? t('deck.kind') : t(TYPE_LABEL[a.type])}
                {a.version ? ` · v${a.version}` : ''} · {a.writing ? t('artifact.writing') : t('artifact.clickToOpen')}
              </span>
            </span>
          </button>
        )
      })}
    </div>
  )
}

/** The answer's text leaves out a picture its steps show already (lib/stepImages.ts) */
export function AnswerImagesShown({ steps, children }: { steps: ViewMessage['steps']; children: ReactNode }) {
  const paths = useMemo(() => new Set(stepImages(steps).map((im) => im.path)), [steps])
  return <StepShownImages.Provider value={paths}>{children}</StepShownImages.Provider>
}

/** The answer in the order of the work (lib/answerFlow.ts, docs/decisions/20261125-interim-text-inline.md): each group
 * of steps, the text written after it (also text between calls that left the answer: Step.interim), the artifact cards
 * after the step that made them, the final answer. `between`: what goes after the work and before the final text (the
 * to-do card, "thinking…"). Top-level quotes copy on their own. */
function AnswerFlow({ m, chatId, streaming, receipt, between, hideSteps = false }: { m: ViewMessage; chatId: string; streaming: boolean; receipt: ViewMessage['receipt']; between: ReactNode; /** an intro deck's answer: its progress block stands for the steps */ hideSteps?: boolean }) {
  const items = useMemo(() => answerFlow(m.content, m.steps, streaming), [m.content, m.steps, streaming])
  // a failed step the AI got past in a later group is not red: decided over the whole answer, once
  const gotPast = useMemo(() => stepsGotPast(m.steps), [m.steps])
  // ...and the failed tries a later call of their kind followed: only the last try says how it ended
  const triedAgain = useMemo(() => stepsTriedAgain(m.steps), [m.steps])
  // finished artifact_doc steps: the answer's cards ask for its artifacts (lib/useChatArtifactDocs.ts)
  const docSteps = useMemo(() => artifactDocSteps(m.steps), [m.steps])
  // the final text (and the cards right after it) come after `between`
  let tail = items.length
  while (tail > 0 && items[tail - 1]!.kind === 'cards') tail--
  if (tail > 0 && items[tail - 1]!.kind === 'text') tail--
  else tail = items.length
  const at = (i: number) => items[i]?.kind
  const render = (it: FlowItem, i: number) => {
    // a gap above anything that follows text (a step group keeps its own gap below)
    const after = at(i - 1) === 'text' || at(i - 1) === 'note'
    switch (it.kind) {
      case 'steps':
        if (hideSteps) return null
        return <div key={it.key} className={clsx(after && 'mt-3')}><Steps steps={it.steps} streaming={it.live} failed={m.status === 'error'} receipt={it.first ? receipt : undefined} gotPast={gotPast} triedAgain={triedAgain} /></div>
      case 'note':
        return <div key={it.key} className={clsx(at(i + 1) !== 'steps' && i + 1 < items.length && 'mb-3', after && 'mt-3')} data-testid="answer-interim"><Markdown text={it.text} streaming={false} /></div>
      case 'text':
        return <Markdown key={it.key} text={it.text} streaming={it.streaming} copyQuotes />
      case 'cards':
        return <ArtifactCards key={it.key} chatId={chatId} messageId={m.id} docSteps={docSteps} className={clsx(i > 0 && at(i - 1) !== 'steps' && 'mt-3', i + 1 < items.length && 'mb-3')} />
    }
  }
  return (
    <>
      {items.slice(0, tail).map((it, i) => render(it, i))}
      {between}
      {items.slice(tail).map((it, i) => render(it, tail + i))}
    </>
  )
}

export function AssistantMessage({
  m,
  chatId,
  isLast,
  busy,
  switchedFrom,
  onRegenerate,
  retryWith,
  onSelectBranch,
  onAskOwnFolder,
  onContinue,
  shareable = false,
  shareRoomId,
  sendHere,
  canRegenerate = true,
  ownAnswer = true,
  canSuggest: canSuggestHere = true,
  onThread,
  reportConversation = false,
  group,
  resumedAfter = false,
}: {
  m: ViewMessage
  /** the server's own continue follows this answer (Message.resumed): its quiet line says it, so this answer shows no
   * cut-off line of its own (one line, not two) */
  resumedAfter?: boolean
  chatId: string
  isLast: boolean
  busy: boolean
  switchedFrom: EngineId | null
  onRegenerate: (m: ViewMessage, with_?: EnginePick) => void
  /** "continue" after an answer that paused at the per-answer limit (the newest answer only) */
  onContinue?: () => void
  /** people who may pick the engine: "retry with another model" next to "retry" on a failed answer */
  retryWith?: { engines: EngineId[]; models: Partial<Record<EngineId, { id: string; label: string }[]>> }
  onSelectBranch: (id: string) => void
  onAskOwnFolder: (path: string) => void
  /** its answers may go to a room ("대화방에 보내기"): a chat known not to be confidential (Safe operations 1A keeps
   * those to themselves; the server refuses them) */
  shareable?: boolean
  /** the room "대화방에 보내기" starts with picked (a side chat opened as a full chat: its room) */
  shareRoomId?: string
  /** a room's side chat (components/rooms/SideChatPanel.tsx): one click to the room or the asked message's thread
   * (rooms/SendHere.tsx) in place of the dialog; `target`: that thread (lib/sideChatSend.ts), null for the room;
   * `onView`: its 보기 */
  sendHere?: { roomId: string; target: SendTarget | null; onView: (sent: SentHere) => void }
  /** false: someone else asked this in a shared chat, so no new answer from me ("retry", "regenerate") */
  canRegenerate?: boolean
  /** false: someone else asked this in a shared chat: its memory steps are theirs, so no 되돌리기 here
   * (docs/decisions/20261125-auto-memory-shared-chats.md) */
  ownAnswer?: boolean
  /** false: "스킬로 제안" is not offered (a shared chat, phase 1: the server refuses it) */
  canSuggest?: boolean
  /** a shared chat's old thread under this answer (docs/decisions/20261116-chat-answer-threads.md, read-only since the
   * group chat: docs/decisions/20261210-shared-chat-group-chat.md): its line opens it. No new threads: no "Reply in
   * thread" any more. Absent: no line (a chat of one person, a room's side chat) */
  onThread?: (focus: boolean) => void
  /** a shared chat drawn as a group chat (docs/decisions/20261210-shared-chat-group-chat.md): the answer is a row of
   * Trina's run, as a room's message (her face, name and time are the run's: docs/decisions/20261210-group-chat-rooms-look.md),
   * under it 복사 · 다시 만들기 as in any chat, and the hover bar 답장 · ⋯ (싫어요, 새 채팅으로 and the rest). `onReply`: a
   * reply to this answer (to people unless it calls Trina); `onNewChat`: a chat only I see that goes on from this answer */
  group?: { onComment?: () => void; comments?: CommentSummary; onNewChat?: () => void }
  /** 👎's sheet may offer "이 답변과 질문 함께 보내기": my own question in my own chat of one person (not shared, not in a
   * project, not a side chat; docs/decisions/20261126-problem-reports.md). The server checks it again. */
  reportConversation?: boolean
}) {
  const t = useT()
  const locale = useLocale()
  const streaming = m.status === 'streaming'
  // a chat file the AI attached (never a blank tile for one this person may not open: the server leaves it out)
  const answerAttachments = uniqueTiles((m.attachments ?? []).filter((a) => a.source === 'chat' && !a.unavailable))
  const queuePos = useQueuePosition(streaming ? m.id : undefined)
  const queueHeld = useQueueHeld(streaming ? m.id : undefined)
  const providerBusy = useProviderBusy(streaming ? m.id : undefined)
  const requests = useChats(useShallow((s) => Object.values(s.requests).filter((r) => r.messageId === m.id)))
  // while a card asks the person (a question or a connection), the AI is not thinking: it waits for them (the card says
  // so; no line above it saying it again, QA TC-ask1-18)
  const waitingForYou = streaming && requests.length > 0
  // an intro deck being made (docs/DECISIONS.md "D2", round 2): one block in place of its steps, from the click (the
  // question ran the deck skill) or once the server has its build
  const build = useMessageBuild(chatId, m.id)
  const question = useChats((s) => (streaming && m.parentId ? s.threads[chatId]?.messages.find((x) => x.id === m.parentId)?.content : undefined))
  const deck = !!build || readsForDeck(m, question)
  // the AI's to-do list of this answer (todo_write): one card that moves on in place
  const todoStep = todoStepOf(m.steps)
  const thinking = streaming && !m.content && !waitingForYou && !deck
  const known = m.error ? ERROR_MESSAGES[m.error.code] : undefined
  const reason = m.error ? chatErrorReason(m.error) : null
  // a server stop cut it off (Message.cutOff): a neutral note with 이어서 하기, never the red "send it again"
  const cutOff = m.status === 'error' && !m.withheld ? m.cutOff : undefined
  // by who reads it (lib/chatErrors.ts): "no AI" with its button for the owner and admins while no AI answers them
  // (another engine's connection, or one added since, keeps the per-engine words); where to fix it for the owner and
  // admins; what happened and who to tell for everyone else. Never the provider's HTTP status (params.status)
  // a guest reads the words everyone reads, with no button: asking or telling an admin is not theirs (the person who
  // invited them turns their AI on; lib/guests.ts)
  const meNow = useMe()
  const myRole = meNow?.user.role
  const guest = myRole === 'guest'
  // a guest with their own sign-in (Me.guest.ai 'own') connects it themselves: "no AI" says so, with "Connect my AI"
  const guestOwn = guest && meGuest(meNow)?.ai === 'own'
  // a guest suggests no skills (the server refuses it: guest walkthrough M1), so the button is not offered
  const canSuggest = canSuggestHere && !guest
  const guestAi = guest ? meNow?.guest?.ai : undefined
  // only when their own limit stopped it (params.own); a team or group limit has another amount
  const guestTokens = guestAi?.mode === 'team' && m.error?.params?.own === true ? guestAi.limitTokens : undefined
  const role = guest ? undefined : myRole
  // the AI could not start on the server: the owner and admins read that trying again won't help, so no "Try again" (TC-3840)
  const adminWords = role === 'owner' || role === 'admin'
  const noAi = useAiAccess((s) => s.loaded && !s.usable)
  // a guest is not told to ask an admin they do not know: the person who invited them
  // at the limit: when it resets (the server's date, params.resetsAt, in the team's time zone: QA TC-2201)
  const resetsAt = m.error?.code === 'budget_exceeded' && typeof m.error.params?.resetsAt === 'string' ? m.error.params.resetsAt : null
  const guestKey = !guest || !m.error ? null : m.error.code === 'budget_exceeded' ? (resetsAt ? 'guest.aiLimitUntil' as const : 'guest.aiLimit' as const) : reason && GUEST_ASKS.has(reason) ? (guestOwn && isNoAiReason(reason) ? 'aiAccess.banner.connectOwn' as const : 'guest.noAi' as const) : null
  // the AI usage used up, and why (lib/chatErrors.ts usageLimitOf: a limit an admin set, or the AI account at its
  // provider's limit): the provider's words say when it comes back (params.until) and what each reader can do
  const usage = m.error ? usageLimitOf(m.error) : null
  const usageUntil = usage?.cause === 'provider' ? usage.until : null
  const said = guestKey ? { key: guestKey, where: null } : usage?.cause === 'provider' ? usageLimitText(usage, guest ? 'guest' : role) : reason ? chatErrorText(reason, role, noAi) : null
  // a free-roam demo's stop or failure (lib/freeRoam.ts): its own plain line, never an AI account's words; a rest with
  // a known time says when to try again, in this person's clock
  const demoText = m.error ? demoAnswerText(m.error, t, locale) : null
  // a free-roam demo: a failed answer whose reason has not arrived yet (the live end before the chat is read again)
  // reads as the demo's "busy" line, never the app's generic "AI could not finish" next to it (12-04 review)
  const freeRoam = useFreeRoam()
  const errText = m.error
    ? demoText !== null ? demoText : guestKey === 'guest.aiLimitUntil' ? (guestTokens
      // a token limit says its amount ("this month's AI limit (5M tokens)"); an older US dollar one reads as before
      ? t('guest.aiLimitTokens', { amount: formatNumber(guestTokens, locale, { notation: 'compact', maximumFractionDigits: 1 }), date: formatResetDay(resetsAt!, locale, meNow?.server.timeZone) })
      : t(guestKey, { date: formatResetDay(resetsAt!, locale, meNow?.server.timeZone) }))
      : said ? t(said.key, said.where || usageUntil ? { ...(said.where ? { path: adminPath(t, said.where) } : {}), ...(usageUntil ? { date: formatResetTime(usageUntil, locale) } : {}) } : undefined)
      : m.error.params?.reason === undefined && known && isDefaultErrorMessage(m.error.code, m.error.message) ? known[locale] : m.error.message
    : null
  const [suggesting, setSuggesting] = useState(false)
  const [sharing, setSharing] = useState(false)
  const [reporting, setReporting] = useState<ReportedAnswer | null>(null)
  // phones: an older answer's row is in its long-press sheet only (IN_SHEET); the newest keeps its row in sight in the AI
  // chat; a room's side chat keeps every answer's row in the sheet (CHATS-17), only its send button stays in sight
  const inSheet = !isLast || !!sendHere
  const branched = m.branch.count > 1
  const press = useMessagePress(!streaming)
  const answeredBy = useAnsweredBy(m)
  // a phone: no hover bar (it never shows there; QA 12-11 found its ⋯ at 0x0), a ⋯ in the row opens the sheet instead
  const phone = useMediaQuery('(max-width: 767.98px)')
  // the AI limit used up is a known state, not a failure: a calm notice with when it starts again, and nothing to try
  // again (it would be refused until then; owner rule: never an error's look for a known state)
  const atLimit = m.status === 'error' && m.error?.code === 'budget_exceeded'
  // a guest whose AI does not answer them (QA TC-7050): a known state too, a calm notice with no Try again (trying again
  // fails the same way); while the guest box under the chat already says it (useGuestNoAi), no second notice here
  const guestNoAnswer = guest && m.status === 'error' && !atLimit && !!reason && GUEST_ASKS.has(reason)
  // (the box's own rule, GuestView useGuestNoAi, read from the store without its load: the page loads ai-access)
  const guestOff = useAiAccess((s) => s.loaded && !s.usable && s.action !== 'connect_own')
  const guestBox = guest && (meGuest(meNow)?.ai === 'none' || guestOff)
  // (an older limit answer may be asked again once the limit has started again)
  const limitNow = atLimit && (!resetsAt || Date.parse(resetsAt) > Date.now())
  const canRetry = !(m.status === 'error' && isLast) && !limitNow && canRegenerate
  const finished = !!m.content && m.status === 'done'
  // an answer that only says something failed is never offered for a room (QA TC-v2f-A3; the server refuses it too)
  // (while the team hides its general rooms and DMs, lib/teamChat.ts: only to a project's own room, so only for someone
  // who is in one; a room's side chat keeps its own one-click send, SendHere)
  const noRoomToSend = useRooms((st) => roomsHiddenFor(meNow) && !st.rooms.some((r) => isProjectRoom(r)))
  const sendable = finished && !(answerEndsInFailure(m.steps ?? []) && !m.files)
  const sendHereOn = !!sendHere && shareable && sendable
  // an old thread under the answer (read-only): its line, while it has replies and the answer is not hidden from me
  const threadable = !!onThread && !m.withheld && (m.status === 'done' || m.status === 'stopped')
  // 👎 (docs/decisions/20261126-problem-reports.md): a finished answer, where this server sends reports and the team allows
  // it (a guest never: Me.team.problemReports is absent for them)
  const reportable = !!meNow?.team?.problemReports && !streaming && !m.local && (m.status === 'done' || m.status === 'error' || m.status === 'stopped')
  const openReport = () => {
    const question = m.parentId ? useChats.getState().threads[chatId]?.messages.find((x) => x.id === m.parentId)?.content ?? '' : ''
    setReporting({ messageId: m.id, conversation: reportConversation && !m.withheld ? { question, answer: m.content } : null })
  }
  // the answer's actions, in the row (a computer, the newest answer on a phone) and in the long-press sheet: the same
  // ones with the same icons (components/messages/MessageActions.tsx); the sheet leaves out what cannot run now
  const copyAction: MessageAction[] = m.content ? [{ id: 'copy', label: t('chat.copyAnswer'), copy: { text: () => m.content, html: () => answerHtml(m.content) }, menuTestId: 'side-answer-copy' }] : []
  // a group chat: 답장 (it asks Trina) on a finished answer, and a chat only I see that goes on from it
  // a shared chat: 댓글 달기 (docs/decisions/20261211-comments-under-answers.md): text under the answer (CommentLine), and
  // in a phone's long press
  const replyAction: MessageAction[] = group?.onComment && !streaming && !m.local ? [{ id: 'comment', label: t('chat.comments.add'), run: group.onComment, testId: 'answer-comment', menuTestId: 'answer-sheet-comment' }] : []
  const newChatAction: MessageAction[] = group?.onNewChat && (m.status === 'done' || m.status === 'stopped') ? [{ id: 'newChat', label: t('chat.group.newChat'), run: group.onNewChat, testId: 'answer-new-chat', menuTestId: 'answer-sheet-new-chat' }] : []
  // send to a room: a finished answer to a room I am in, as my message (ShareToRoom); a room's side chat has its own
  // one-click send under the answer instead (SendHere)
  const shareAction: MessageAction[] = shareable && sendable && !sendHere && !noRoomToSend ? [{ id: 'sendToChat', label: t('chat.shareToRoom'), run: () => setSharing(true), testId: 'share-to-room', menuTestId: 'answer-sheet-share' }] : []
  // "슬랙에 보내기" (components/SendToSlack.tsx): a finished answer, for someone with a linked Slack account; never in a
  // confidential chat (`shareable` is off there; the server refuses it too)
  const slackLinked = useSlackLinked()
  const slackTitle = useChats((s) => s.chats.find((c) => c.id === chatId)?.title ?? '')
  const slackAction: MessageAction[] = shareable && sendable && slackLinked && !m.withheld ? [{ id: 'sendToSlack', label: t('slackSend.action'), run: () => openSendToSlack({ item: { kind: 'answer', chatId, messageId: m.id }, title: slackTitle, excerpt: m.content.replace(/[#*_`>\[\]()!|~-]+/g, ' ').replace(/\s+/g, ' ').trim() }), testId: 'send-to-slack', menuTestId: 'answer-sheet-slack' }] : []
  // the newest failed answer has "Try again" in its error box: one control for one action
  const retryAction: MessageAction[] = canRetry ? [{ id: 'regenerate', label: t('chat.regenerate'), run: () => onRegenerate(m), disabled: busy, testId: 'regenerate', menuTestId: 'side-answer-regenerate' }] : []
  // a guest has no skills (docs/DECISIONS.md "Guests: only what they were invited to")
  const suggestAction: MessageAction[] = canSuggest && !guest && finished ? [{ id: 'suggestSkill', label: t('suggest.button'), run: () => setSuggesting(true), testId: 'suggest-skill', menuTestId: 'side-answer-suggest' }] : []
  const reportAction: MessageAction[] = reportable ? [{ id: 'report', label: t(group ? 'chat.group.dislike' : 'problemReport.thumbsDown'), run: openReport, testId: 'report-answer', menuTestId: 'side-answer-report' }] : []
  const rowMore = [...shareAction, ...slackAction, ...retryAction, ...suggestAction, ...reportAction]
  // a group chat's ⋯ on the hover bar: 싫어요 and 새 채팅으로 first (the mockup's order), then what the answer had (다시
  // 만들기 stays in the row under it, as in any chat)
  const groupMore = [...reportAction, ...newChatAction, ...shareAction, ...slackAction, ...suggestAction]
  // (not while an answer runs: the row's retry is off then, and the sheet leaves it out)
  const sheetActions: MessageAction[] = streaming ? [] : group
    // a phone's long press (or its ⋯) in a shared chat: 댓글 달기 · 복사 · 다시 만들기 in the mockup's words, then the
    // sends a computer has in its ⋯ (대화방에 보내기, 슬랙에 보내기: QA 12-11, a phone could not reach them)
    ? [...replyAction, ...copyAction.map((a) => ({ ...a, label: t('common.copy') })), ...retryAction.filter((a) => !a.disabled).map((a) => ({ ...a, label: t('chat.comments.regenerate') })), ...shareAction, ...slackAction]
    : [...copyAction, ...(m.content ? [{ id: 'selectText' as const, label: t('messages.selectText'), run: press.selectText, menuTestId: 'message-select-text' }] : []), ...rowMore.filter((a) => !a.disabled)]

  // the answer's Undo (stepUndo.tsx): what it did that can be taken back (a memory, a skill, the trash), the person's own
  // answer only, once it ended; in sight next to its actions, also on an older answer and on a phone (audit A #4)
  const undoCount = ownAnswer && !streaming && !m.local ? undoableSteps(m.steps).length : 0
  const undoScope = useMemo(() => (undoCount ? { chatId, messageId: m.id, count: undoCount } : null), [chatId, m.id, undoCount])
  const restoredTrash = useRestoredTrash(m.steps, m.id)

  // after the work and before the final answer: the to-do card, "the provider is busy", "thinking…"
  const between = (
    <>
      {todoStep?.todos && <TodoCard todos={todoStep.todos} streaming={streaming} />}
      {providerBusy && !waitingForYou && (queuePos === undefined || queuePos === 0) && (
        <p className="mb-2 text-sm text-muted" role="status" data-testid="provider-busy">{t('chat.providerBusy')}</p>
      )}
      {thinking && (queuePos === undefined || queuePos === 0) && (
        <div className="flex h-7 items-center gap-1" aria-label={t('chat.thinking')} role="status">
          <span className="dot h-1.5 w-1.5 rounded-full bg-faint" />
          <span className="dot h-1.5 w-1.5 rounded-full bg-faint" />
          <span className="dot h-1.5 w-1.5 rounded-full bg-faint" />
          {!m.steps.length && <span className="ml-2 text-sm text-faint">{t('chat.thinking')}</span>}
        </div>
      )}
    </>
  )

  if (m.withheld) {
    return (
      <div className="group" data-testid="assistant-message" data-message-id={m.id} data-status={m.status} data-withheld="">
        <p className="text-reading leading-reading text-faint" data-testid="answer-withheld">{t('rooms.withheldAnswer')}</p>
        {branched && (
          <div className="mt-1.5 -ml-1.5 flex items-center" data-testid="withheld-branch">
            <BranchNav m={m} onSelect={onSelectBranch} disabled={busy} />
          </div>
        )}
      </div>
    )
  }

  return (
    <div className={clsx(group ? messageRowClass(false) : 'group', press.box)} data-testid="assistant-message" data-message-id={m.id} data-status={m.status} aria-busy={streaming} data-selecting={press.selecting ? '' : undefined} data-run-row={group ? '' : undefined} {...press.bind}>
      {/* the model that answered is the sheet's title */}
      {/* (a shared chat's sheet has no title: Comment, Copy and Regenerate only) */}
      <MessageActionSheet signal={press.signal} request={press.request} actions={sheetActions} title={group ? undefined : answeredBy ?? undefined} testId="side-message-menu" />
      {/* a group chat: More on the hover bar, as a room's message (a finished answer); Comment is under the answer */}
      {group && !streaming && !phone && groupMore.length > 0 && <MessageActions layout="float" actions={groupMore} moreTestId="answer-more" moreFooter={answeredBy ? <p className="border-t border-line px-2 pt-1.5 pb-1 text-xs text-faint" data-testid="answer-model-line">{answeredBy}</p> : undefined} />}
      {/* a group chat's row turns selection off (a long press opens its sheet on a touch screen): a mouse selects the
          answer's words again (rooms/MessageRun.tsx WORDS) */}
      <div className={clsx('min-w-0 text-reading', group && WORDS)}>
        {switchedFrom && m.engine && (
          <div className="mb-3 flex items-center gap-2 text-xs text-faint">
            <span className="h-px flex-1 bg-line" />
            {t('chat.engineSwitched', { engine: ENGINE_LABEL[m.engine] })}
            <span className="h-px flex-1 bg-line" />
          </div>
        )}
        {streaming && queuePos !== undefined && queuePos > 0 && (
          <p className="mb-2 text-sm text-muted" role="status" data-testid="queue-position">
            {/* why it waits, always (QA 12-04 NEW-A-4): other answers working, or memory / chats waiting on cards */}
            {t('chat.queued', { n: queuePos })} <span className="text-faint" data-testid="queue-reason">{t(queueHeld === 'memory' ? 'chat.queuedMemory' : queueHeld === 'cards' ? 'chat.queuedCards' : 'chat.queuedBusy')}</span>
          </p>
        )}
        {deck ? <DeckProgress build={build} steps={m.steps} streaming={streaming} start={Date.parse(m.createdAt)} chatId={chatId} /> : (
          // a side chat: a post's 보기 goes the way its sent line's does (the panel's onView)
          <StepPostView.Provider value={sendHere ? (p) => sendHere.onView({ to: p.threadRootId ? 'thread' : 'room', roomId: p.roomId, rootId: p.threadRootId ?? null, messageId: p.messageId, cut: false }) : null}>
            <StepMemoryOwn.Provider value={ownAnswer}>
              <AnswerUndoContext.Provider value={undoScope}>
                <AnswerImagesShown steps={m.steps}><AnswerFlow m={m} chatId={chatId} streaming={streaming} receipt={m.receipt} between={between} /></AnswerImagesShown>
              </AnswerUndoContext.Provider>
            </StepMemoryOwn.Provider>
          </StepPostView.Provider>
        )}
        {deck && between}
        {deck && <AnswerImagesShown steps={m.steps}><AnswerFlow m={m} chatId={chatId} streaming={streaming} receipt={undefined} between={null} hideSteps /></AnswerImagesShown>}
        {/* a card appeared: said to screen readers only (the card itself is the one place on screen, QA TC-ask1-18) */}
        {waitingForYou && (
          <p className="sr-only" role="status" data-testid="waiting-for-you">
            {t('chatux.waitingForYou')}
          </p>
        )}
        {/* what the AI did for the person, from the server's record on the step (a share, a stop, a post): where its
            confirmation card was, so that card reads as turning into this one */}
        {m.steps.map((s) => (s.shared?.teamFolder && !s.parentId ? <TeamFolderCard key={s.id} shared={s.shared} folder={s.shared.teamFolder} /> : s.shared && !s.parentId ? <ShareCard key={s.id} shared={s.shared} fixes={s.fixes} endedAt={s.endedAt} /> : s.posted && !s.parentId ? <PostedCard key={s.id} posted={s.posted} endedAt={s.endedAt} /> : s.scheduled && !s.parentId ? <ScheduledCard key={s.id} scheduled={s.scheduled} /> : s.folders?.length && !s.parentId ? <MyFoldersCard key={s.id} folders={s.folders} more={s.moreFolders} /> : null))}
        {/* cards of one kind from this answer show as one card, one press (lib/cardBatch.ts) */}
        {groupCards(requests).map((g) => {
          const r = g[0]!
          // (a first card alone too while the answer runs: the rest of its group may still come, and one press must cover them)
          if (showsAsBatch(g) || (streaming && gathers(r.request))) return <BatchCard key={groupKey(r) ?? r.request.requestId} cards={g} answerRunning={streaming} />
          return r.request.kind === 'connect_service' ? <ConnectCard key={r.request.requestId} request={r.request} /> : <AskCard key={r.request.requestId} req={r} />
        })}
        {/* the server's next steps for this answer (Step.fixes): "3 people can't open it yet. [Let them view]" */}
        <StepFixes steps={m.steps} />
        {/* files the AI attached to this answer for the chat's people (a chat shared with people: server
            chat/work-file-tool.ts), the same tiles as a message's own attachments */}
        {answerAttachments.length > 0 && (
          <div className="mt-3 flex flex-wrap items-end gap-2" data-testid="answer-attachments">
            {answerAttachments.map((a) => (
              <AttachmentView key={a.id} a={a} align="start" chatId={chatId} />
            ))}
          </div>
        )}
        {m.files && <FileSummary files={m.files} onAskOwnFolder={onAskOwnFolder} disabled={busy} restored={restoredTrash} />}
        {!streaming && m.sourceCount ? <SourcesList chatId={chatId} messageId={m.id} count={m.sourceCount} /> : null}
        {atLimit && (
          <div role="status" className="mt-3 flex items-start gap-2 rounded-xl border border-line bg-subtle px-3 py-2 text-sm" data-testid="answer-limit">
            <CirclePause size={16} className="mt-1.5 shrink-0 text-muted" aria-hidden />
            <span className="min-w-0 flex-1 py-1 leading-6 break-keep text-ink">{errText}</span>
          </div>
        )}
        {guestNoAnswer && !guestBox && (
          <div role="status" className="mt-3 flex flex-wrap items-start gap-2 rounded-xl border border-line bg-subtle px-3 py-2 text-sm" data-testid="answer-guest-no-ai">
            <Info size={16} className="mt-1.5 shrink-0 text-muted" aria-hidden />
            <span className="min-w-0 flex-[1_1_12rem] py-1 leading-6 break-keep text-ink">{errText}</span>
            {isLast && guestOwn && isNoAiReason(reason) && <span className="ml-auto flex"><AiAccessButton /></span>}
          </div>
        )}
        {cutOff && (isLast ? (
          // a server stop (an update, a restart) cut it off: its text and steps stand, the work goes on from here; the
          // server continues it by itself after the restart, so this shows only where it did not (or not yet)
          <div role="status" className="mt-3 flex flex-wrap items-start gap-2 rounded-xl border border-line bg-subtle px-3 py-2 text-sm" data-testid="answer-cut-off" data-cause={cutOff}>
            <CirclePause size={16} className="mt-1.5 shrink-0 text-muted" aria-hidden />
            <span className="min-w-0 flex-[1_1_12rem] py-1 leading-6">
              <span className="font-medium text-ink">{t(cutOff === 'update' ? 'chat.cutOff.update' : 'chat.cutOff.restart')}</span> <span className="text-muted">{t('chat.cutOff.tip')}</span>
            </span>
            {onContinue && (
              <Button size="sm" variant="primary" className="ml-auto" disabled={busy} onClick={onContinue} data-testid="continue">
                <Play size={13} aria-hidden /> {t('chat.limit.continue')}
              </Button>
            )}
          </div>
        ) : !resumedAfter && (
          <p className="mt-2 flex items-center gap-1.5 text-xs text-faint" data-testid="answer-cut-off" data-cause={cutOff}>
            <CirclePause size={11} className="shrink-0" aria-hidden />
            {t(cutOff === 'update' ? 'chat.cutOff.update' : 'chat.cutOff.restart')}
          </p>
        ))}
        {m.status === 'error' && !atLimit && !guestNoAnswer && !cutOff && (
          <div role="alert" className="mt-3 flex flex-wrap items-start gap-2 rounded-xl bg-danger-soft px-3 py-2 text-sm text-danger" data-testid="answer-error">
            <AlertTriangle size={16} className="mt-2 shrink-0" aria-hidden />
            {/* at least ~12rem for the text: on a phone the buttons go to their own line instead of squeezing it; one
                line of text is as tall as the buttons, so text, icon and buttons share a centre line */}
            <span className="min-w-0 flex-[1_1_12rem] py-1 leading-6">{errText ?? t(freeRoam ? 'demo.free.busy' : 'chat.answerFailed')}</span>
            {isLast && canRegenerate && !(reason === 'engine_start_failed' && adminWords) && (
              <span className="ml-auto flex flex-wrap justify-end gap-2">
                {isNoAiReason(reason) && (!guest || guestOwn) && <AiAccessButton />}
                {reason === 'engine_missing' && <NotReadyButton role={role} />}
                {/* used up until a later time (or for a week, the time not told): the same AI is refused until then, so
                    only "another model" (when there is one), never "Try again" (QA TC-f3-01) */}
                {!(usage?.cause === 'provider' && (!usageUntil || Date.parse(usageUntil) > Date.now())) && (
                  <Button size="sm" variant="secondary" disabled={busy} onClick={() => onRegenerate(m)} data-testid="retry">
                    <ActionIcon id="regenerate" size={13} /> {t('common.retry')}
                  </Button>
                )}
                {/* the AI could not start on the server: another model starts the same way and fails the same (QA TC-3521) */}
                {retryWith && retryWith.engines.length > 0 && reason !== 'engine_start_failed' && <RetryWithModel m={m} busy={busy} retryWith={retryWith} onPick={(p) => onRegenerate(m, p)} />}
              </span>
            )}
          </div>
        )}
        {m.status === 'stopped' && (
          <p className="mt-2 flex items-center gap-1.5 text-xs text-faint" data-testid="answer-stopped" data-reason={m.stoppedFor?.reason}>
            <Square size={11} className="shrink-0 fill-current" aria-hidden />
            {/* stopped because its requester's account went: why, by name (QA TC-7431) */}
            {m.stoppedFor ? t(m.stoppedFor.reason === 'requester_removed' ? 'chat.stoppedRemoved' : 'chat.stoppedDisabled', { name: m.stoppedFor.name }) : t('chat.stopped')}
          </p>
        )}
        {m.status === 'done' && m.stopReason && (
          // not an error and not a stop by the person: the answer so far stands, the work can go on from here
          <div role="status" className="mt-3 flex flex-wrap items-start gap-2 rounded-xl border border-line bg-subtle px-3 py-2 text-sm" data-testid="answer-paused" data-reason={m.stopReason}>
            <CirclePause size={16} className="mt-1.5 shrink-0 text-muted" aria-hidden />
            <span className="min-w-0 flex-[1_1_12rem] py-1 leading-6">
              <span className="font-medium text-ink">{t('chat.limit.title')}</span> <span className="text-muted">{t(m.stopReason === 'time_limit' ? 'chat.limit.time_limit' : 'chat.limit.tool_limit')}</span>
            </span>
            {isLast && onContinue && (
              <Button size="sm" variant="primary" className="ml-auto" disabled={busy} onClick={onContinue} data-testid="continue">
                <Play size={13} aria-hidden /> {t('chat.limit.continue')}
              </Button>
            )}
          </div>
        )}
        {m.historyTrimmed && isLast && (m.status === 'done' || m.status === 'stopped') && (
          // the newest answer only: it says what the AI has now, not a warning about the past (no summary yet)
          <p role="note" className="mt-3 flex items-start gap-1.5 text-xs leading-5 text-muted" data-testid="memory-note">
            <History size={13} className="mt-0.5 shrink-0" aria-hidden />
            <span>
              {t(m.historySmallModel ? 'chat.memory.smallModel' : 'chat.memory.note')} <span className="text-faint">{t(m.historySmallModel ? 'chat.memory.smallModelTip' : 'chat.memory.tip')}</span>
            </span>
          </p>
        )}
        {/* a shared chat: right under the answer, the comments under it (grey; orange while some are unread), or Comment
            on hover with none; the line opens them */}
        {group && !streaming && !m.local && group.onComment && <CommentLine summary={group.comments} onOpen={group.onComment} />}
        {!streaming && (
          // phones: an older answer's actions and model name are in its long-press sheet, its branch switch stays in sight;
          // without one the row takes no room
          // (a side chat: the send button stays in sight under every finished answer)
          // (a phone: the 44 px tap boxes touch, no gap, so the icons stand 44 px apart, the closest a 44 px target allows)
          // (with an Undo or "Undone" the row stays in sight: the rest of its buttons keep their own phone rule)
          <div className={clsx('mt-1.5 -ml-1.5 flex flex-wrap items-center gap-1 select-none max-md:gap-0', !isLast && !undoScope && ON_HOVER, inSheet && !branched && !sendHereOn && !undoScope && IN_SHEET)} data-testid="answer-actions">
            {undoScope && <AnswerUndo steps={m.steps} scope={undoScope} />}
            <MessageActions layout="row" actions={copyAction} className={clsx('flex items-center gap-1 max-md:gap-0 md:contents', inSheet && IN_SHEET)} testId="answer-actions-tap" />
            {/* a group chat: Regenerate beside Copy (Reply and the rest are on the hover bar) */}
            {group && <MessageActions layout="row" actions={retryAction} className={clsx('flex items-center gap-1 max-md:gap-0 md:contents', inSheet && IN_SHEET)} testId="answer-actions-tap-more" />}
            {/* a room's side chat sends the answer to its room or the asked message's thread with one click (SendHere), in
                sight in its panel on a phone too */}
            {sendHereOn && (
              <span className="flex items-center md:contents" data-testid="answer-actions-send">
                <SendHere chatId={chatId} answerId={m.id} roomId={sendHere!.roomId} target={sendHere!.target} onView={sendHere!.onView} />
              </span>
            )}
            {/* a group chat on a phone: ⋯ opens the long-press sheet (Send to a conversation and the rest), for a finger or a mouse */}
            {group && phone && sheetActions.length > 0 && (
              <span className={clsx('flex items-center', inSheet && IN_SHEET)}>
                <IconButton label={t('common.more')} onClick={press.open} className="touch-hit" data-testid="answer-more-phone">
                  <EllipsisVertical size={13} aria-hidden />
                </IconButton>
              </span>
            )}
            {!group && <MessageActions layout="row" actions={rowMore} className={clsx('flex items-center gap-1 max-md:gap-0 md:contents', inSheet && IN_SHEET)} testId="answer-actions-tap-more" />}
            <BranchNav m={m} onSelect={onSelectBranch} disabled={busy} />
            {/* the model that answered: a group chat says it in the hover bar's ⋯ menu (and the phone sheet's title) */}
            {!group && (m.model || m.engine) && !(m.status === 'error' && reason === 'engine_start_failed') && <AnsweredBy m={m} className={clsx(inSheet && IN_SHEET)} />}
          </div>
        )}
        {/* the thread under it: always in sight (a phone too), the line opens it */}
        {threadable && <ThreadLine summary={m.thread} onOpen={() => onThread!(false)} testId="chat-thread-line" />}
        {sendHere && shareable && !streaming && <SendHereNote answerId={m.id} />}
        {suggesting && (
          <SuggestSkillDialog source={{ kind: 'message', chatId, messageId: m.id }} initialContent={m.content} onClose={() => setSuggesting(false)} />
        )}
        {reporting && <ProblemReportSheet answer={reporting} onClose={() => setReporting(null)} />}
        {sharing && <ShareToRoom chatId={chatId} messageId={m.id} answer={m.content} roomId={shareRoomId} onClose={() => setSharing(false)} />}
      </div>
    </div>
  )
}

/** The plain name of the AI that wrote an answer: the model's name from the list the person may pick from ("Claude
 * Sonnet"), else the AI's ("Claude"), the raw model id only when nothing else is known. */
export function answeredByName(m: Pick<ViewMessage, 'engine' | 'model'>, models: Partial<Record<EngineId, { id: string; label: string }[]>>): string | null {
  const engine = m.engine as EngineId | null
  const list = engine ? models[engine] ?? [] : []
  // the server keeps the id the AI reported: an alias ("sonnet") or a full id ("claude-sonnet-4-5-…")
  const hit = m.model ? list.find((x) => x.id === m.model) ?? (engine === 'claude-code' ? list.find((x) => m.model!.includes(x.id)) : undefined) : undefined
  const ai = engine ? ENGINE_LABEL[engine] : undefined
  // (a gateway's model has no display name: its label is the id, and "Claude claude-…" would say it twice)
  if (hit) return ai && engine === 'claude-code' && hit.label !== hit.id && !hit.label.startsWith(ai) ? `${ai} ${hit.label}` : hit.label
  return ai ?? m.model ?? null
}

/** Which AI answered, for the people who choose the AI (owner, admins, people the admin allowed): a quiet info button
 * with the plain name in its tooltip, and a toast on touch (no tooltips there). Everyone else sees nothing: a model id
 * under each answer reads like an error code to them, and ChatGPT and Claude do not stamp one either. */
/** "Answered by <model>", for people who may pick the engine, else null */
function useAnsweredBy(m: ViewMessage): string | null {
  const t = useT()
  const me = useMe()
  const chooser = canChooseEngine(me) && !!(m.model || m.engine)
  const models = useEngines((s) => s.models)
  const load = useEngines((s) => s.load)
  // the list the plain names come from (a chat page loads it already; a room's side chat may not have)
  useEffect(() => { if (chooser) void load() }, [chooser, load])
  if (!chooser) return null
  const name = answeredByName(m, models)
  return name ? t('chat.answeredBy', { ai: name }) : null
}

function AnsweredBy({ m, className }: { m: ViewMessage; className?: string }) {
  const label = useAnsweredBy(m)
  if (!label) return null
  return (
    <IconButton label={label} onClick={() => toast({ level: 'info', text: label })} className={clsx('touch-hit', className)} data-testid="answer-model">
      <Info size={13} />
    </IconButton>
  )
}

/** "다른 모델로 다시 시도": the engines and models the person may pick, for a new answer to the same question. A phone: the
 * choices as a sheet (EngineSheet; a tap outside, Escape or Back closes it); a computer: the small list, which a click
 * outside or Escape closes too. */
function RetryWithModel({ m, busy, retryWith, onPick }: { m: ViewMessage; busy: boolean; retryWith: NonNullable<Parameters<typeof AssistantMessage>[0]['retryWith']>; onPick: (p: EnginePick) => void }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const phone = useMediaQuery('(max-width: 767.98px)')
  const box = useRef<HTMLDivElement>(null)
  // below the button when it fits, else above, capped to the room (lib/popoverFit)
  const list = useRef<HTMLUListElement>(null)
  const fit = usePopoverFit(open, box, list, 288, 'below')
  useEffect(() => {
    if (!open) return
    const close = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false)
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      setOpen(false)
      box.current?.querySelector<HTMLElement>('[data-testid="retry-other-model"]')?.focus()
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', key)
    }
  }, [open])
  const current = { engine: (m.engine ?? undefined) as EngineId | undefined, model: m.model }
  if (phone && !busy) return <EngineSheet engines={retryWith.engines} models={retryWith.models} current={current} onPick={onPick} label={t('chat.retryOtherModel')} title={t('chat.retryOtherModel')} look="secondary" testId="retry-other-model" />
  return (
    <div ref={box} className="relative">
      <Button size="sm" variant="secondary" disabled={busy} aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen((v) => !v)} data-testid="retry-other-model">
        {t('chat.retryOtherModel')} <ChevronDown size={13} aria-hidden />
      </Button>
      {open && (
        <ul ref={list} role="listbox" aria-label={t('chat.retryOtherModel')} style={fit.style} data-side={fit.side} className="absolute right-0 z-30 w-64 overflow-y-auto rounded-xl border border-line-soft bg-surface p-1 text-ink shadow-pop animate-pop-in" onMouseLeave={() => setOpen(false)}>
          <EngineOptions
            engines={retryWith.engines}
            models={retryWith.models}
            current={current}
            onPick={(p) => {
              setOpen(false)
              onPick(p)
            }}
          />
        </ul>
      )}
    </div>
  )
}
