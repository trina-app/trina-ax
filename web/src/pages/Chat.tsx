// The chat screen: the visible branch with streaming answers and the composer. Regenerate and edit make a new
// branch (the AI's team-folder changes are not undone — the confirm dialog says so); "‹ 2/3 ›" switches branches.
// A message sent while an answer runs waits under the conversation and goes when the answer is done
// (store/sendQueue.ts, components/chat/QueuedMessages.tsx); while the AI waits for the answer to its question, the
// message box answers that question instead (lib/askAnswer.ts).
// Under the box a chat only I see says so (components/chat/WhoSees.tsx, docs/DECISIONS.md "Who sees it, always"): "나만
// 봐요" or "나와 관리자만 봐요"; a group chat has no line there: its header's faces and 공유 say who sees it (owner,
// docs/decisions/20261210-group-chat-no-who-sees-line.md); in a shared chat, for whoever may change its project's members, the line
// opens the members dialog, and the chat is read again after a save.
// A shared project chat (Chat.shared, docs/DECISIONS.md "Shared project chats"): the people of its project see it and may
// continue it. The header has its mark, the line under the box says how many see it, other people's messages carry
// their names, and only what the person may do is offered (rename and the engine: its creator; delete: its creator or a
// project editor; stop: whoever asked; edit and regenerate: their own messages; no move, team files only). A message
// sent while an answer runs, mine or someone else's, waits under the conversation as in a private chat; the server sends
// the waiting messages of different people in the order they were queued, and the others see only how many wait
// (docs/decisions/20261118-shared-chat-queued-sends.md). While someone else's question is answered a line above the box
// says whose; the others get no live text, so the messages are read again when that turn starts and ends. While safe
// operations are on it is read-only.
// Files from this computer dropped anywhere on the screen (its header, the messages, the box) go into the box
// (components/FileDropZone.tsx); a chat in the trash or a read-only one says why nothing can be attached.
// `?answer=<messageId>` (an item of the widening list, components/WideningList.tsx): the branch holding that answer, for
// this view only (the chat's active branch is not changed for anyone), scrolled to it and lit for a moment; an answer
// no longer there opens the chat at its end with "That message is no longer here." On a phone, opened from a sharing
// dialog's list, a bar "‹ Back to sharing" leads back to it (store/wideningDraft.ts).
import { APP, type Provenance } from '../lib/provenance'
import { questionRowProps } from '../lib/chatStream'
import { mentionIds, mentionsOutside, quoteOfMessage, quoteOfPeople, type TimelineItem } from '../lib/groupChat'
import { commentsOf, usePeopleMessages, EMPTY_PEOPLE } from '../store/peopleMessages'
import { useFaceOf, usePeople } from '../store/people'
import { ChatNotifyMark, ChatNotifyMenu, FloatChip } from '../components/chat/GroupChat'
import { AllComments, ChatCommentsCard, ChatterHint, chatterHint, CommentsPanel, mentionsAllIn, withheldAnswers } from '../components/chat/Comments'
import { reloadAsked } from '../store/live'
import clsx from 'clsx'
import { sharedNote } from '../lib/sharedNote'
import { composerInset } from '../components/chat/composerBox'
import { GuestNoAi, useGuestAiOff, useGuestNoAi } from '../components/GuestView'
import { isNoAiReason } from '../lib/aiAccess'
import { ResultSuggestion } from '../components/onboarding/ResultSuggestion'
import { ArrowDown, ChevronLeft, Ellipsis, Globe, Loader2, MessageCircle, RotateCcw, Trash2 } from 'lucide-react'
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { chatErrorReason, uuidv7, type Attachment, type Chat, type CommentSummary, type Effort, type EngineId, type Project, type ReplyQuote, type ReplyTo, type UserRef } from '@mycel/shared/api'
import { api, API, errorText, isApiError } from '../lib/api'
import { isPeopleShared, noLongerMemberOf, noLongerSharedWith, privateInTeamProject, refusalKey, refusalReason, shareBlockOf, shareKindOf, sharedRights } from '../lib/sharedChat'
import { answerTooLong, BoxAnswers, choiceWaiting, composerAnswer, composerQuestion, picksOf } from '../lib/askAnswer'
import { desktop, isDesktop, usePaneState } from '../lib/desktop'
import { FolderChip } from '../components/chat/FolderChip'
import { HereFaces, useChatHere, useWorkCardFolded, WorkCardButton, WorkCardFloat, WorkFilesSheet, type WorkCardData } from '../components/chat/WorkCard'
import { visibleComments, WORK_FILES_MAX, workCardRoom, workCardShows, workComments, workFiles, workFolder, type WorkMessage } from '../lib/workCard'
import { chatColumnPx, rootFontPx } from '../lib/chatWidth'
import { useTextSize } from '../lib/textSize'
import { rememberChat } from '../lib/teamAttach'
import { readDraft } from '../lib/localData'
import { fromWire } from '../lib/roomRefs'
import { useBackLink } from '../lib/back'
import { aiName } from '../lib/tabs'
import { AiMark } from '../components/rooms/AiFace'
import { formatDate } from '../lib/format'
import { chatPurgeAt, chatTrashDays } from '../lib/chat-trash'
import { focusInPlace, linkedAnswer, linkedStep } from '../lib/linkedAnswer'
import { CHAT_ROW, farFromBottom, holdPlace, listPlace, restorePlace, useStickToBottom } from '../lib/stickToBottom'
import { useWaitingMerge } from '../lib/mergeStart'
import { useLocale, useT } from '../i18n'
import { chatEnd, chatPlace, keepChatPlace, showThrough, useChats } from '../store/chats'
import { chatChanged } from '../store/live'
import { freshDraft, useWideningDraft } from '../store/wideningDraft'
import { useSessionMarkers } from '../store/sessionMarkers'
import { readChatMentions, useChatMentions } from '../store/chatMentions'
import { useEngines } from '../store/engines'
import { canChooseEngine, isAdmin, useMeStrict, useSession } from '../store/session'
import { useRooms } from '../store/rooms'
import { isGuestMe } from '../lib/guests'
import { emptyThread, rowButtonsWait, runningMessage, savedFilesFrom, type ViewMessage } from '../store/thread'
import { QueueFull, stopAndSendQueued, useSendQueue } from '../store/sendQueue'
import { toast } from '../store/ui'
import { LinkAskAccess } from '../components/LinkAskAccess'
import Composer, { type ComposerHandle, type EngineChoice } from '../components/chat/Composer'
import { changeChat, trashChat, useChatActions } from '../components/chat/chatActions'
import { AssistantMessage, UserMessage } from '../components/chat/Messages'
import { ChromeTip } from '../components/chrome/ChromeTip'
import { ChatEventLine, ForkedFromLine, eventsBetween, useAudienceEvents } from '../components/chat/ChatEvents'
import { ImageGroup, ViewerMeta } from '../components/ImageViewer'
import QueuedMessages from '../components/chat/QueuedMessages'
import { ChatProjectCrumb, MoveToProjectDialog, useChatProject } from '../components/chat/ChatProject'
import type { EnginePick } from '../components/chat/EngineMenu'
import { ChatTitleMenu } from '../components/chat/ChatTitleMenu'
import { PrivateChatMark, SharedByLine, SharedChatMark, SharedReadOnly, sharedByOf } from '../components/chat/SharedChat'
import { WhoSeesLine } from '../components/chat/WhoSees'
import { openChatShare, startShare, useSharedWithNames } from '../components/chat/ChatShareDialog'
import { HeaderShare, WhoSeesWords } from '../components/HeaderShare'
import { useSideRoomLabel } from '../components/chat/SideChatShareDialog'
import ShareToRoom from '../components/chat/ShareToRoom'
import { ProjectRoomButton, useProjectRoom } from '../components/rooms/ProjectRoomButton'
import { PeopleStack, useProjectPeople } from '../components/ProjectPeople'
import { ProjectMembersDialog } from '../components/ProjectMembersDialog'
import { useProjects } from '../store/projects'
import { useTrashLines } from '../components/ProjectTrashNote'
import { Button, CopyButton, EmptyState, IconButton, Skeleton, useAnnounce, useMediaQuery } from '../components/ui'
import { LoadError } from '../components/LoadError'
import { Tooltip } from '../components/Tooltip'
import { FileDropZone } from '../components/FileDropZone'
import { isolate } from '../components/handover/isolate'
import { RoomSideColumn } from '../components/rooms/RoomSideColumn'
import { ChatThreadPanel } from '../components/chat/ChatThreadPanel'
import { closeSidePanel, getSidePanel, openFilePreview, useSidePanel, type PreviewFile } from '../lib/sidePanel'
import { chatFileLinkStep, chatFileName } from '../lib/chatFileLink'
import { ChatLinks } from '../components/Markdown'
import { useFolderWords } from '../lib/folderLabels'
import { useForkKind } from '../components/chat/forkItems'
import { holdKeyboard } from '../lib/keyboardHold'

/** Where a link goes inside a translated sentence ({projects} in chat.notFoundManage): split there. */
const SLOT = '\u0000'

export default function ChatPage() {
  const { chatId, messageId, target, people } = useParams()
  // ?answer= read again when it changes on the same chat (an answer of the widening list opened from this chat's own
  // Share dialog on a phone)
  const [params] = useSearchParams()
  // /c/:chatId/t/:messageId: the thread under that answer, beside the chat (the same view: the chat stays as it was)
  // /c/:chatId/m/:target: a notification's tap on a message of a chat shared with people (push paths carry no query):
  // the same as ?answer=
  // /c/:chatId/p/:people: the same for a people message of a group chat (a mention's notice, its push; never a branch)
  const focus = target ?? params.get('answer')
  // (/m/ is a notice's link: its message is lit as a mention's is; ?answer= keeps no look, the owner's rule of 2026-11-21)
  // (not keyed by /p/<id>: closing the comments takes it off the address, and the chat stays as it is; a new /p/ link
  // on the same chat focuses its comment again, ChatView's focusPeople)
  return <ChatView key={`${chatId}:${focus ?? ''}`} chatId={chatId!} threadRoot={messageId ?? null} focus={people ? null : focus} focusPeople={people ?? null} fromNotice={!!target} />
}

function ChatView({ chatId, threadRoot, focus, focusPeople = null, fromNotice = false }: { chatId: string; threadRoot: string | null; focus: string | null; focusPeople?: string | null; fromNotice?: boolean }) {
  // ?answer= (or /m/<id>): this view shows that message's branch; what is in memory for the chat may be another branch,
  // so it is read again (before the first read below)
  const [params] = useSearchParams()
  const [focusAnswer] = useState(() => {
    const id = focus
    if (id) {
      showThrough(chatId, id)
      useChats.setState((s) => { const { [chatId]: _, ...threads } = s.threads; return { threads } })
    }
    return id
  })
  useEffect(() => () => showThrough(chatId, null), [chatId])
  // ?file=<id>: a chat file's link (an answer's attached file, /c/<chat>?file=<id>): its viewer opens beside the chat,
  // named as the chat's messages name it (the bytes and every check stay behind the chat's file route)
  const fileParam = params.get('file')
  const fileName = useChats((s) => {
    if (!fileParam) return null
    for (const m of s.threads[chatId]?.messages ?? []) for (const a of (m as { attachments?: { id: string; name: string }[] }).attachments ?? []) if (a.id === fileParam) return a.name
    return null
  })
  const t = useT()
  const locale = useLocale()
  const me = useMeStrict()
  const folderWords = useFolderWords()
  // "Add to current chat" on the file screen goes here
  useEffect(() => rememberChat(me.user.id, chatId), [me.user.id, chatId])
  // session markers: this chat is on screen in this window (store/sessionMarkers.ts marks it seen while the window is
  // visible and the list says an answer came since: Chat.unseen; the history row's dot and "?" go, in every window and on
  // every device)
  useEffect(() => {
    useSessionMarkers.getState().setOnScreen(chatId)
    return () => {
      if (useSessionMarkers.getState().onScreen === chatId) useSessionMarkers.getState().setOnScreen(null)
    }
  }, [chatId])
  // my unread mentions in this chat's threads (the counts on its row in the 프로젝트 panel and on its project's page) count
  // as read once it is open, in both places and on the rail's and the phone tab's 프로젝트 mark (store/chatMentions.ts);
  // also when they arrive after it opened (a reload straight into the chat reads them after the page is up, a new one
  // while it is on screen)
  const mentionedHere = useChatMentions((s) => s.byChat.has(chatId))
  useEffect(() => { if (mentionedHere) void readChatMentions(chatId) }, [chatId, mentionedHere])
  const announce = useAnnounce()
  const navigate = useNavigate()
  const backLink = useBackLink()
  // my chat list, or a shared chat of someone else's that this screen shows (store/chats.ts `others`)
  const chatFromList = useChats((s) => s.chats.find((c) => c.id === chatId) ?? s.others[chatId])
  // a chat opened from a list that already holds it (a project page's rows: someone else's shared chat is not in my list
  // yet) shows its title, crumb and people on the first frame, before the read comes back (QA TC-1293)
  const location = useLocation()
  const handed = (location.state as { chat?: Chat } | null)?.chat
  const [chat, setChat] = useState<Chat | null>(chatFromList ?? (handed?.id === chatId ? handed : null))
  const thread = useChats((s) => s.threads[chatId]) ?? emptyThread()
  const { loadThread, loadOlder, send, stop, regenerate, edit, selectBranch, upsertChat, discardLocal } = useChats.getState()
  const [loadError, setLoadError] = useState<unknown>(null)
  const [loading, setLoading] = useState(!useChats.getState().threads[chatId])
  // the file link's viewer only once the chat opened and the file is mine to open (lib/chatFileLink.ts, QA TC-6935): a
  // chat that does not open keeps its own notice alone (a viewer opened from before closes), a file that does not open
  // gets one plain line and no viewer, never "This format can't be previewed" with a Download that cannot work
  const fileStep = chatFileLinkStep({ file: fileParam, loading, loadError, name: fileName })
  // once per chat and link: older messages loaded later, or the language changed, never reopen a viewer the person closed
  const fileLinkDone = useRef<string | null>(null)
  const notFoundText = useRef('')
  notFoundText.current = t('preview.notFound')
  useEffect(() => {
    if (loadError) {
      const p = getSidePanel()
      if (p?.kind === 'file' && p.file.source === 'chat' && p.file.chatId === chatId) closeSidePanel()
      return
    }
    if (!fileParam || (fileStep !== 'open' && fileStep !== 'look')) return
    const key = `${chatId}:${fileParam}`
    if (fileLinkDone.current === key) return
    fileLinkDone.current = key
    if (fileStep === 'open') return void openFilePreview({ source: 'chat', chatId, fileId: fileParam, name: fileName! })
    let live = true
    let settled = false
    api.call(API.chatFileVersions, { params: { id: chatId, fileId: fileParam } }).then(
      (v) => {
        if (!live) return
        settled = true
        const name = chatFileName(v)
        if (name) openFilePreview({ source: 'chat', chatId, fileId: fileParam, name })
        else toast({ level: 'info', text: notFoundText.current })
      },
      () => { if (live) { settled = true; toast({ level: 'info', text: notFoundText.current }) } },
    )
    return () => {
      // (left before the answer came: the next run asks again)
      if (!settled && fileLinkDone.current === key) fileLinkDone.current = null
      live = false
    }
  }, [fileStep, chatId, fileParam, fileName, loadError])
  // diagrams, images and code highlighting grow the page after the text arrived, and a phone's keyboard shrinks the
  // list: stay at the bottom if we were there (lib/stickToBottom.ts)
  const list = useStickToBottom()
  const { scroller, content, stick } = list
  const composer = useRef<ComposerHandle>(null)
  const guestNoAi = useGuestNoAi()
  const guestHere = isGuestMe(me)
  // a guest whose invite gave no AI: nothing on this page offers to ask Trina (QA TC-b4s s2)
  const guestAiOff = useGuestAiOff() && guestHere
  const [olderBusy, setOlderBusy] = useState(false)
  // the reader scrolled up far from the newest message: a round button above the box takes them back (QA AP-043)
  const [away, setAway] = useState(false)
  // the header's rule shows only once the conversation is scrolled under it (docs/decisions/20261211-ui-polish-composer.md)
  const [scrolled, setScrolled] = useState(false)
  useEffect(() => { setAway(false) }, [chatId])
  const models = useEngines((s) => s.models)
  const engines = useEngines((s) => s.engines)
  const loadEngines = useEngines((s) => s.load)
  // the engine / model are the admin's choice: the picker and "retry with another model" only for people allowed
  const choose = canChooseEngine(me)
  // "대화방에 보내기" only from a chat known not to be confidential (Safe operations 1A: every chat while the server says so)
  // a guest with no conversation to send to (a project's guest, usually): no button that opens an empty list (guest
  // walkthrough S1). A member always has the everyone room
  const guestNowhere = useRooms((s) => isGuestMe(me) && s.loaded && !s.failed && s.rooms.length === 0)
  const shareable = !!chat && !chat.confidential && !me.server.allChatsConfidential && !guestNowhere
  // the chat's one line about the person's own Chrome stays under the answer it first showed under (prefs.chromeTip)
  const chromeTipMsg = useSession((s) => (s.status.kind === 'signed-in' ? s.status.me.user.prefs?.chromeTip?.msg || null : null))
  const actions = useChatActions()
  // a shared project chat: what this person may do in it, whose question is being answered (not mine), and read-only
  // while safe operations are on
  const shared = chat?.shared
  // Fork / "Continue in a chat only you see" (POST /api/chats/:id/fork; components/chat/chatActions.ts fork): from the
  // end of the branch on screen (my own unsent messages left out)
  const forkHere = (c: Chat, at?: string) => void actions.fork(c, at ?? (useChats.getState().threads[c.id]?.messages ?? []).filter((m) => !m.local).at(-1)?.id)
  // an answer's 새 채팅으로 (go on from it in a new chat): a private chat's as a shared one's, where the server forks it
  // (useForkKind; phone review 12-11: one action set for both kinds)
  const forkKind = useForkKind(chat ?? { projectId: null })
  const rights = sharedRights(chat, me.user.id)
  const othersTurn = shared?.answering ?? null
  const sharedLine = sharedNote(chat)
  const readOnly = !!shared && !!me.server.allChatsConfidential
  // a shared chat is a group chat with Trina in it (docs/decisions/20261210-shared-chat-group-chat.md): people messages
  // merged with the conversation, my messages on the right, others' on the left, the box's "to Trina / to people"
  // a group chat: shared with someone else (a project chat nobody else sees yet is still mine alone: no switch). A room's
  // side chat (sideRoomId) is not one: it keeps its own way (its answers go to the room; Mute in its title menu)
  const groupView = !!shared && !chat?.sideRoomId && (!!shared.audienceHidden || shared.audience > 1)
  // comments: not in a chat I may only read, not in a deleted one (docs/decisions/20261211-comments-under-answers.md)
  const canComment = groupView && !readOnly && !chat?.deletedAt
  // the comments open beside the chat (a sheet on a phone): an answer's id, 'chat' for the chat's own, null: closed
  const [commentsFor, setCommentsFor] = useState<string | null>(null)
  // opened by 댓글 달기: its box takes the caret, the keyboard held up from the tap on a touch screen (lib/keyboardHold.ts;
  // phone review 12-11)
  const [commentWrite, setCommentWrite] = useState(false)
  const openComments = (id: string, write = false) => {
    if (write && canComment) holdKeyboard()
    setCommentWrite(write && canComment)
    setCommentsFor(id)
  }
  // closed: a mention's link (/c/<chat>/p/<id>) that opened them goes off the address, so Back or a reload does not open
  // them again (phone review 12-11)
  const closeComments = () => {
    setCommentsFor(null)
    setAllComments(false)
    setCommentWrite(false)
    if (focusPeople) navigate(`/c/${chatId}${location.search}${location.hash}`, { replace: true })
  }
  // "이 채팅의 댓글": the right column on a computer (an answer's comments picked there open over it, with ← back to it),
  // the bottom sheet on a phone
  const [allComments, setAllComments] = useState(false)
  const openAllComments = () => { setCommentsFor(null); setCommentWrite(false); setAllComments(true) }
  useEffect(() => { setCommentsFor(null); setAllComments(false) }, [chatId])
  const peopleView = usePeopleMessages((s) => s.byChat[chatId]) ?? EMPTY_PEOPLE
  // the comments on the chat itself (no answer under them)
  const chatComments = useMemo(() => commentsOf(peopleView.items, null), [peopleView.items])
  // comments that came in while the chat is open (a chat.people event): counted under their answer at once, and unread
  // while that answer's comments are not open (the server's count comes with the next read of the messages)
  const seenComments = useRef<Set<string> | null>(null)
  const [liveComments, setLiveComments] = useState<Record<string, { n: number; unread: number; people: UserRef[] }>>({})
  useEffect(() => { seenComments.current = null; setLiveComments({}) }, [chatId])
  useEffect(() => {
    if (!peopleView.loaded) return
    if (!seenComments.current) { seenComments.current = new Set(peopleView.items.map((p) => p.id)); return }
    const fresh = peopleView.items.filter((p) => !p.local && !p.id.startsWith('local:') && !seenComments.current!.has(p.id) && p.answerId)
    if (!fresh.length) return
    for (const p of fresh) seenComments.current.add(p.id)
    setLiveComments((was) => {
      const next = { ...was }
      for (const p of fresh) {
        const k = p.answerId!
        const cur = next[k] ?? { n: 0, unread: 0, people: [] }
        const other = p.author?.id !== me.user.id && commentsFor !== k
        next[k] = { n: cur.n + 1, unread: cur.unread + (other ? 1 : 0), people: p.author ? [p.author, ...cur.people.filter((u) => u.id !== p.author!.id)].slice(0, 3) : cur.people }
      }
      return next
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [peopleView.items, peopleView.loaded])
  // opening an answer's comments reads them: no unread left in this window
  useEffect(() => { if (commentsFor && liveComments[commentsFor]?.unread) setLiveComments((was) => ({ ...was, [commentsFor]: { ...was[commentsFor]!, unread: 0 } })) }, [commentsFor, liveComments])
  /** an answer's comment line: the server's summary with what came in since */
  const commentSummaryOf = (m: ViewMessage): CommentSummary | undefined => {
    const live = liveComments[m.id]
    if (!live) return m.comments
    const base = m.comments ?? { count: 0, unread: 0, people: [] }
    return { count: base.count + live.n, unread: commentsFor === m.id ? 0 : base.unread + live.unread, people: [...live.people, ...base.people.filter((u) => !live.people.some((x) => x.id === u.id))].slice(0, 3) }
  }
  useEffect(() => {
    if (!groupView) return
    void usePeopleMessages.getState().load(chatId)
    // the server could not resume the socket: read them again
    return reloadAsked.on(() => void usePeopleMessages.getState().load(chatId))
  }, [groupView, chatId])
  // every chat.updated of this chat on screen (below: chatChanged)
  const [chatRev, setChatRev] = useState(0)
  // who "@" may mention: the people who see the chat now, read again on every change of the chat (someone added and
  // someone removed keeps how many see it the same, and a chat with a group in it says no number: audienceHidden)
  const [audience, setAudience] = useState<UserRef[]>([])
  // and whether "@전체" is mine to use in its comments (docs/decisions/20261221-comment-mention-everyone.md)
  const [everyone, setEveryone] = useState(false)
  useEffect(() => {
    if (!groupView || readOnly) return
    let live = true
    api.call(API.chatMentionPeople, { params: { id: chatId } }).then((r) => { if (live) { setAudience(r.people); setEveryone(!!r.everyone) } }, () => {})
    return () => { live = false }
  }, [groupView, readOnly, chatId, shared?.audience, chatRev])
  // what the next Trina-addressed send carries besides its text (taken by the send below)
  const sendExtra = useRef<{ replyTo?: ReplyTo; quote?: ReplyQuote; mentions?: string[] } | null>(null)
  const takeExtra = () => { const x = sendExtra.current; sendExtra.current = null; return x ?? {} }
  // "@name" of a teammate who cannot see the chat, after my last send: told to me alone
  const [outside, setOutside] = useState<string[]>([])
  // after a tap on a quote: "Back to latest" until I am at the end again
  const [jumped, setJumped] = useState(false)
  // Trina's answer ended out of sight: "Trina answered ↑" (its id)
  const [answeredChip, setAnsweredChip] = useState<string | null>(null)
  // the title menu's "Notifications": opens the level menu (counts up)
  const [notifyAsk, setNotifyAsk] = useState(0)
  // no title yet while the chat is read: nothing, not "Untitled" (that is a chat without one)
  const title = chat ? chat.title || t('chat.untitled') : loading ? '' : t('chat.untitled')
  useEffect(() => {
    if (chatFromList) setChat(chatFromList)
  }, [chatFromList])
  // a merge chat made at the end of the welcome steps starts here, while it is on screen (lib/mergeStart.ts)
  useWaitingMerge(chat, {
    started: (id) => void api.call(API.getChat, { params: { id } }).then((c) => { setChat(c); upsertChat(c) }, () => {}),
    error: (e) => toast({ level: 'error', text: errorText(e, locale, t('error.network')) }),
  })

  // the title menu's "Move to project" (components/chat/ChatProject.tsx); the project's name before the title comes
  // from the projects store there
  const projectId = chat?.projectId ?? null
  const [movingProject, setMovingProject] = useState(false)
  // the line under the box, once the chat is here: whether nobody else sees it by a rule (Project.alone) and its
  // members dialog, for a shared chat whose members I may change, from its project as the header's crumb asked for it
  // (store/projects.ts)
  const project = useProjects((s) => (projectId ? s.byId[projectId] : undefined))
  const [members, setMembers] = useState(false)
  // a chat shared with people and groups (docs/DECISIONS.md "Chats shared with people and groups"): its creator's line
  // opens the Share dialog; to someone not told how many see it (a group in it), the names it is shared with
  const people = isPeopleShared(chat)
  const sharedBy = sharedByOf(chat, me.user.id)
  const sharedNames = useSharedWithNames(people && !!shared?.audienceHidden ? chatId : null, shared?.by, me.user.id)
  // someone else's chat shared with me that nobody else sees now (its creator's account is off): it is still theirs,
  // shared with me, never "Only you can see this chat" (QA TC-2263)
  // who changed its people, between the messages (QA TC-7289): read again when how many see it or the messages change
  // and again when a file of the chat gets a new version (a restore's line: QA TC-v1c-01). My own chat outside projects
  // reads them once too: one that went back to being only mine keeps its lines ("{actor} left", QA TC-v1a-02); nothing
  // new comes to it while nobody else is in it
  const filesAt = useMemo(() => thread.messages.reduce((at, m) => (m.attachments ?? []).reduce((x, a) => (a.updated && a.updated.at > x ? a.updated.at : x), at), ''), [thread.messages])
  const ownLines = !!chat && !chat.shared && !chat.projectId && !chat.sideRoomId
  // ...and on every change of the chat itself (chat.updated: someone added and someone removed keeps how many see it the
  // same, QA TC-b3s-16) and every new version of one of its pages (a page's restore line, QA b3s S-033)
  const pagesRev = useChats((s) => s.artifactsRev[chatId] ?? 0)
  const audienceEvents = useAudienceEvents((people || ownLines) && chat && !chat.deletedAt ? chatId : null, people ? `${shared?.audience ?? 0}:${thread.messages.length}:${filesAt}:${chatRev}:${pagesRev}` : `own:${pagesRev}`)
  const sharedToMeAlone = people && !!shared && !rights.creator && !shared.audienceHidden && (shared.audience ?? 0) <= 1
  // a group chat (shared with someone else): no line under the box, the header's faces and 공유 open who sees it (owner,
  // docs/decisions/20261210-group-chat-no-who-sees-line.md)
  const who = chat && !groupView ? (
    <WhoSeesLine
      shared={shared ? { audience: shared.audience, alone: project?.alone } : null}
      place="chat"
      // its creator's account gone: that, in place of who shared it (QA TC-7431; everyone listed still sees it)
      text={people && shared?.byGone && !rights.creator ? (shared.byGone.state === 'deleted' ? t('chat.share.byGoneDeleted', { name: shared.by.name, date: formatDate(shared.byGone.until, locale) }) : t('chat.share.byGoneDisabled', { name: shared.by.name }))
        : people && shared?.audienceHidden ? (sharedNames ? t('chat.share.sharedWith', { names: sharedNames }) : t('chat.sharedLabel')) : sharedToMeAlone ? t('chat.share.sharedToMeAlone', { name: shared!.by.name }) : undefined}
      // everyone in it opens the Share dialog: its creator to change it, anyone else its read-only list (QA TC-7265)
      onOpen={people ? (!chat.deletedAt ? () => openChatShare(chat) : undefined) : shared && project?.membersEditable ? () => setMembers(true) : undefined}
      openLabel={people ? t(rights.creator ? 'chat.share.changeWho' : 'chat.share.seeWho') : undefined}
      // a chat made with "Continue in a new chat": only mine, where it came from, the original unchanged
      {...(chat.forkedFrom ? { forkedFrom: chat.forkedFrom } : {})}
    />
  ) : undefined
  // Share at the top right of the header (docs/DECISIONS.md "Share in the title row"; components/HeaderShare.tsx), the
  // one place to share a chat (the title menu has no Share any more): what the title menu's Share opened (shareKindOf:
  // the Share dialog of my chat outside projects, the members' share of my private chat in a team project, the
  // explanation with Move of my chat in a personal project); on a shared project chat, the project's members dialog for
  // whoever may change them (as the line under the box). Anyone else: no button, who sees it stays beside where it was.
  // a room's side chat (✦): its room in the header's words, and whether I am still in it (my rooms, once read)
  const sideRoomId = chat?.sideRoomId ?? null
  const sideRoomName = useSideRoomLabel(sideRoomId)
  const roomsLoaded = useRooms((s) => s.loaded)
  const inSideRoom = useRooms((s) => !!sideRoomId && s.rooms.some((r) => r.id === sideRoomId))
  const sideRoomGone = !!sideRoomId && roomsLoaded && !inSideRoom
  const shareKindRaw = chat && !chat.deletedAt ? shareKindOf(chat, project, me.user.id, !!me.server.allChatsConfidential) : null
  // (a side chat whose room I left: nobody to share it with; its reason says so)
  const shareKind = shareKindRaw === 'room' && sideRoomGone && !shared ? null : shareKindRaw
  // where my chat can't be shared, why, in Share's place (docs/decisions/20261202-side-chat-share-room.md)
  const shareBlock = chat && !shareKind ? shareBlockOf(chat, me.user.id, !!me.server.allChatsConfidential, sideRoomGone) : null
  const shareReason = shareBlock ? t(`chat.shareBlocked.${shareBlock}`) : null
  const projectChat = !!shared && !people
  const onShare = shareKind ? () => startShare({ id: chat!.id, title: chat!.title ?? title, projectId: chat!.projectId, shared: chat!.shared, ...(chat!.sideRoomId ? { sideRoomId: chat!.sideRoomId } : {}) }, shareKind) : projectChat && project?.membersEditable && !chat?.deletedAt ? () => setMembers(true) : undefined
  // who sees it, beside Share (a computer; a phone's line under the box says it): a shared project chat by its project's
  // faces (they open the members, read only for whoever cannot change them), else in words
  const projectPeople = useProjectPeople(projectChat && project ? project : null)
  // (never a guest of the project but the chat's own creator: a guest sees no one else's shared chat, so is not among
  // who sees it; QA TC-b4s s2, the faces showed 정하늘 while the line said 3)
  const seers = projectChat && projectPeople ? projectPeople.people.filter((x) => !x.guest || x.id === shared?.by.id) : null
  const faces = seers && seers.length > 1 ? seers : null
  // who has it open now, me last: the work card's list and the header's green rings, one read (a confidential chat: none)
  const here = useChatHere(chatId, groupView && !chat?.confidential && !me.server.allChatsConfidential, me.user)
  // a side chat: whose room it is beside, or (shared with the room) the room's people
  const whoWords = !chat ? null : sideRoomId && !shared ? (sideRoomName ? t('chat.sideOf', { room: sideRoomName }) : t('chat.whoMe'))
    // (a side chat is shared only with its room's people: docs/decisions/20261202-side-chat-share-room.md)
    : sideRoomId && shared && people ? t('chat.roomShare.who', { room: sideRoomName ?? t('chat.roomShare.thatRoom'), n: shared.audience })
    : !shared ? t('chat.whoMe') : shared.audienceHidden ? t('chat.sharedLabel') : t('projects.visibilityPeople', { n: shared.audience })
  // who sees it, opened from the header (the words or faces; a phone: its people mark, for every shared chat, since a
  // phone shows no "shared by" line): a chat shared with people and groups opens its Share dialog (who started it, who
  // sees it, 나가기), a shared project chat its members
  const openWho = people && !chat?.deletedAt ? () => openChatShare(chat!) : projectChat && project ? () => setMembers(true) : undefined
  // a group chat's faces in the header (a computer and a phone): a project's people, else the people who see the chat
  // (GET …/mention-people) and me, each with the people directory's photo (never only a letter for someone who has one). They replace the
  // count and the people icon; a click opens who sees it (its Share dialog with 나가기, or the project's members)
  const faceOf = useFaceOf()
  const chatFaces = useMemo(() => (groupView && audience.length ? [{ ...faceOf(me.user), ...(me.user.avatarVersion ? { avatarVersion: me.user.avatarVersion } : {}) }, ...audience.map(faceOf)] : null), [groupView, audience, faceOf, me.user])
  const stack = faces ?? chatFaces
  // green rings only when someone besides me has it open (my own ring alone says nothing, as HereFaces)
  const hereRings = here && here.length > 1 ? here : null
  const headerWho = stack ? <PeopleStack people={stack} here={hereRings} onOpen={openWho ?? (() => setMembers(true))} testId="chat-header" />
    : whoWords ? <><HereFaces here={here} testId="chat-header" /><WhoSeesWords words={whoWords} onOpen={openWho} testId="chat-who-sees" /></> : null
  // someone else's chat shared with me: when it can't be opened any more, it says so (QA TC-1405)
  const wasSharedWithMe = useRef(false)
  if (people && shared && shared.by.id !== me.user.id) wasSharedWithMe.current = true

  useEffect(() => {
    if (choose) void loadEngines()
  }, [choose, loadEngines])

  // a failed read's error stays until a read works: the notice stays while it reads again (components/LoadError.tsx).
  // When both reads fail, the page keeps the chat read's error, whichever answer came first: it is the one that says why
  // the chat cannot be opened (a project left or in the trash; QA TC-1403), the messages' plain 404 says less.
  const load = useCallback(async () => {
    try {
      const read = chatFromList ? Promise.resolve(chatFromList) : api.call(API.getChat, { params: { id: chatId } })
      const [c] = await Promise.all([read, loadThread(chatId).catch(async (e: unknown) => { await read; throw e })])
      setLoadError(null)
      setChat(c)
      // someone else's shared chat: kept up to date by chat.updated while it is on screen, without joining my list. Only a
      // copy read now: the store's own copy (chatFromList) may be older than a chat.updated that came while the messages
      // were read (opening it reads its unread messages: putting the copy of before back kept the Projects mark)
      if (c.shared && !c.shared.mine && c !== chatFromList) upsertChat(c)
      // messages this browser kept waiting for an answer in this chat (a reload, the app reopened)
      useSendQueue.getState().restore(me.user.id, chatId)
    } catch (e) {
      setLoadError(e)
    } finally {
      setLoading(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatId])
  useEffect(() => {
    void load()
  }, [load])
  // a change of this chat while it is on screen (store/live.ts chatChanged): its people lines are read again, and a page
  // that could not open it ("no longer shared with me") reads it again when it comes back to me, as a reload would (QA
  // TC-b3s-16: someone added me while my old link was open)
  const failedNow = useRef<unknown>(null)
  useEffect(() => { failedNow.current = loadError }, [loadError])
  // (one read again at a time: several changes in a row are one)
  const reloading = useRef(false)
  useEffect(() => chatChanged.on((e) => {
    if (e.chatId !== chatId) return
    setChatRev((n) => n + 1)
    if (!failedNow.current || reloading.current || !e.chat || e.chat.deletedAt || e.change === 'deleted' || e.change === 'purged') return
    reloading.current = true
    void load().finally(() => { reloading.current = false })
  }), [chatId, load])
  // the chat left my lists while it is on screen (chat.updated "deleted": I lost the shared chat when a project's
  // members changed, it went to a trash or was purged; also a list read again after a reconnect): read it again, so a
  // chat I can no longer open shows the not-found page instead of its old messages and a box that cannot send, and one
  // in a trash shows the trash line, as a reload would (QA TC-961). A reply that comes after the chat came back to a
  // list (an undo, the member added back) changes nothing.
  const wasListed = useRef(!!chatFromList)
  useEffect(() => {
    const was = wasListed.current
    wasListed.current = !!chatFromList
    if (!was || chatFromList) return
    const back = () => { const s = useChats.getState(); return s.chats.some((x) => x.id === chatId) || !!s.others[chatId] }
    api.call(API.getChat, { params: { id: chatId } }).then(
      (c) => { if (!back()) setChat(c) },
      (e) => { if (isApiError(e, 'not_found') && !back()) setLoadError(e) },
    )
  }, [chatId, chatFromList])

  const messages = thread.messages
  // a chat shared with people: the files its creator added as copies (docs/decisions/20261121-share-chat-files.md) open
  // for every link to their old place, for everyone (one file, not two). In any shared chat (a shared project chat too)
  // a link that does not open for me asks the server what I can do (components/ChatFileAsk.tsx): ask the creator to add
  // a file the chat made, or ask to view a teammate's file someone linked here (QA after #651), else one plain line
  const sharedChat = !!shared
  const chatLinks = useMemo(() => {
    const copies = new Map<string, PreviewFile>()
    for (const m of messages) for (const a of m.role === 'assistant' ? m.attachments : []) if (a.source === 'chat' && a.origin === 'shared-copy' && a.from) copies.set(a.from, { source: 'chat', chatId, fileId: a.id, name: a.name })
    return copies.size || sharedChat ? { chatId, copies, ask: sharedChat } : null
  }, [messages, chatId, sharedChat])
  const running = runningMessage(messages)
  // the conversation and the people messages by time (a chat of one person: the conversation alone)
  // the whole history is here (a group chat: its people messages too): what goes at its very top shows
  const allHere = !thread.nextCursor
  // the conversation only: people talk in comments under the answers (docs/decisions/20261211-comments-under-answers.md),
  // never as rows of the stream
  const timeline = useMemo((): TimelineItem<ViewMessage>[] => messages.map((m, i) => ({ kind: 'message' as const, m, i })), [messages])
  // "read by N" on my newest people message (the server sends it only in chats of 20 people or fewer)
  const dirById = usePeople((s) => s.byId)
  // a group chat: the directory, for its runs' faces and names and its mentions' names (one read per page load)
  useEffect(() => { if (groupView) void usePeople.getState().load() }, [groupView])
  /** a waiting reply's quote, from what this page holds (the conversation or the people messages) */
  const queuedQuote = (r: { kind: 'message' | 'people'; id: string }): ReplyQuote | null => {
    if (r.kind === 'people') { const p = peopleView.items.find((x) => x.id === r.id); return p ? (p.deleted ? { kind: 'people', id: p.id, author: p.author, text: '', deleted: true } : quoteOfPeople(p)) : null }
    const m = messages.find((x) => x.id === r.id)
    return m ? quoteOfMessage(m) : null
  }
  const mentionedOf = (ids: readonly string[]) => ids.map((id) => ({ id, name: dirById[id]?.name ?? audience.find((p) => p.id === id)?.name ?? (id === me.user.id ? me.user.name : '') })).filter((x) => x.name)

  /** a group chat: read older people messages until they reach back to `at` (a place someone opens or taps further back
   * than the people messages read so far); true when it read any */
  const reachPeopleBack = async (at: string): Promise<boolean> => {
    let read = false
    for (let k = 0; k < 40; k++) {
      const v = usePeopleMessages.getState().byChat[chatId]
      if (!groupView || !v?.nextCursor || (v.items[0] && v.items[0].createdAt <= at)) break
      await usePeopleMessages.getState().loadOlder(chatId).catch(() => {})
      if (usePeopleMessages.getState().byChat[chatId]?.nextCursor === v.nextCursor) break
      read = true
    }
    return read
  }
  /** a message lit for about 2 s (index.css [data-flash]): a tapped quote's original, a mention opened from 알림 */
  const flash = (el: HTMLElement) => {
    el.removeAttribute('data-flash')
    void el.offsetWidth
    el.setAttribute('data-flash', '')
    setTimeout(() => el.removeAttribute('data-flash'), 2100)
  }
  const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())))

  // ?answer=: scroll to it and mark it (`data-focused`, no look: only the place, owner 2026-11-21) for a moment, once it is read; gone (or
  // hidden from me): say so
  const focused = useRef(false)
  useEffect(() => {
    // a group chat: once its people messages are here (they decide where the timeline starts)
    if (!focusAnswer || focused.current || loading || loadError || (groupView && !peopleView.loaded)) return
    focused.current = true
    const m = messages.find((x) => x.id === focusAnswer)
    const find = () => (m && !m.withheld ? scroller.current?.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(focusAnswer)}"]`) : null)
    void (async () => {
      // an answer older than the people messages read so far: they read back to it first (mergeTimeline starts there)
      if (m && !m.withheld && !find() && (await reachPeopleBack(m.createdAt))) await nextFrame()
      const el = find()
      // a message the AI found in a past chat (?answer= of any message, docs/decisions/20261130-past-chat-search.md): gone,
      // or further back than the first page reaches (THROUGH_PAGE_MAX on the server)
      if (!el) { toast({ level: 'info', text: t(!m && thread.nextCursor ? 'chat.messageTooFar' : 'share.widenList.gone') }); return }
      stick.current = false
      requestAnimationFrame(() => {
        el.scrollIntoView({ block: 'center' })
        el.setAttribute('data-focused', '')
        setTimeout(() => el.removeAttribute('data-focused'), 2400)
        // a notice's message (/m/: a mention in a question to Trina, QA 12-10) is lit as a people message's (/p/) is
        if (fromNotice) flash(el)
      })
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusAnswer, loading, loadError, messages.length, groupView, peopleView.loaded])
  // /c/<chat>/p/<id> (a mention's notice): the comment, read back to it if it is older than those read so far; its
  // answer's comments open (or the chat's own) and the comment there is lit. Deleted, or the chat no longer mine to see:
  // said so (docs/decisions/20261211-comments-under-answers.md)
  const focusedPeople = useRef(false)
  useEffect(() => { focusedPeople.current = false }, [focusPeople])
  useEffect(() => {
    if (!focusPeople || focusedPeople.current || loading || (!loadError && groupView && !peopleView.loaded)) return
    focusedPeople.current = true
    const item = () => usePeopleMessages.getState().byChat[chatId]?.items.find((x) => x.id === focusPeople)
    void (async () => {
      if (!loadError && groupView) {
        for (let k = 0; k < 40 && !item(); k++) {
          const v = usePeopleMessages.getState().byChat[chatId]
          if (!v?.nextCursor) break
          await usePeopleMessages.getState().loadOlder(chatId).catch(() => {})
          if (usePeopleMessages.getState().byChat[chatId]?.nextCursor === v.nextCursor) break
        }
      }
      const it = item()
      if (!it || it.deleted || loadError || !groupView) { toast({ level: 'info', text: t('share.widenList.gone') }); return }
      openComments(it.answerId ?? 'chat')
      for (let k = 0; k < 20; k++) {
        await nextFrame()
        const el = document.querySelector<HTMLElement>(`[data-testid="comments-panel"] [data-testid="people-message"][data-message-id="${CSS.escape(focusPeople)}"]`)
        if (el) { el.scrollIntoView({ block: 'center' }); flash(el); return }
      }
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusPeople, loading, loadError, groupView, peopleView.loaded])
  // a phone that came from a sharing dialog's list: the way back to it
  const phone = useMediaQuery('(max-width: 767.98px)')
  // the header's project: a computer's crumb, a phone's title-menu item
  const crumbProject = useChatProject(projectId)
  // a phone's group chat: the title, its faces and one ⋯ (the approved cut-first header, plan
  // docs/AGENTS/plan/*-chat-header-faces.md); the ⋯ holds what the row's icons did: who sees it (Share and 나가기 are
  // in that dialog) and the project's room, with the title menu's own items; no work card there (the faces' rings say
  // who is here, the folder's files are in Drive)
  const phoneGroup = phone && groupView && !!chat && !chat.deletedAt
  const [moreAsk, setMoreAsk] = useState(0)
  const projectRoom = useProjectRoom(project)
  // the work card (components/chat/WorkCard.tsx, lib/workCard.ts): the chat's folder and newest files, and in a group
  // chat who has it open now. It floats in the right margin when the chat's area leaves room beside the message column
  // (which then moves left as it must) and no thread column is open; else the header's button opens it.
  const [area, setArea] = useState<HTMLDivElement | null>(null)
  const [areaW, setAreaW] = useState(0)
  useLayoutEffect(() => {
    if (!area) return
    setAreaW(area.clientWidth)
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => setAreaW(area.clientWidth))
    ro.observe(area)
    return () => ro.disconnect()
  }, [area])
  const [workFolded, setWorkFolded] = useWorkCardFolded()
  // a comment picked in "이 채팅의 댓글" or the work card: its answer in sight and its comments open
  const openCommentsAt = (answerId: string | null) => {
    // (a computer keeps the list under it: the comments' ← goes back to it)
    if (phone) setAllComments(false)
    openComments(answerId ?? 'chat')
    if (answerId) requestAnimationFrame(() => { const el = scroller.current?.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(answerId)}"]`); if (el) { stick.current = false; el.scrollIntoView({ block: 'center' }); flash(el) } })
  }
  const commentActs = useRef({ mentionedOf, openCommentsAt, openAllComments })
  commentActs.current = { mentionedOf, openCommentsAt, openAllComments }
  // the work card's 댓글 (a shared chat): the list "이 채팅의 댓글" reads, live with it; unread as the comment lines say
  const workCommentData = useMemo<WorkCardData['comments']>(() => {
    if (!groupView) return undefined
    const w = workComments(visibleComments(peopleView.items, withheldAnswers(messages)), me.user.id, (id) => { const m = messages.find((x) => x.id === id); return m ? commentSummaryOf(m)?.unread ?? 0 : 0 })
    return { ...w, mentionedOf: (ids) => commentActs.current.mentionedOf(ids), onOpen: (id) => commentActs.current.openCommentsAt(id), onAll: () => commentActs.current.openAllComments() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupView, peopleView.items, messages, liveComments, commentsFor, me.user.id])
  // every file of the chat (a phone's ⋯ "이 채팅의 파일 (N)" and its sheet), the card the newest WORK_FILES_MAX of them;
  // the card (and its header button) only when it has files or comments (lib/workCard.ts workCardShows)
  const workAll = useMemo<WorkCardData | null>(() => {
    if (!chat || chat.deletedAt) return null
    // (a group chat's people messages carry files too: in the time order of the timeline, mine on their way left out)
    const files = workFiles(groupView ? timeline.flatMap((x): WorkMessage[] => (x.kind === 'message' ? [x.m] : x.p.id.startsWith('local:') || x.p.deleted ? [] : [{ id: x.p.id, role: 'user', author: x.p.author, createdAt: x.p.createdAt, attachments: x.p.attachments }])) : messages, Infinity)
    const folder = workFolder(chat.projectId ? project?.folderPath : null, files)
    return { chatId, files, folder, shared: groupView, meId: me.user.id, comments: workCommentData }
  }, [chat, messages, timeline, project?.folderPath, groupView, chatId, me.user.id, workCommentData])
  const [filesSheet, setFilesSheet] = useState(false)
  // (the card: the newest files, how many there are in all, and "모두 보기" opening the whole list when there are more)
  const workData = useMemo<WorkCardData | null>(() => (workAll && workCardShows(workAll.files.length, workAll.comments?.count ?? 0) ? { ...workAll, files: workAll.files.slice(0, WORK_FILES_MAX), fileCount: workAll.files.length, onAllFiles: () => setFilesSheet(true) } : null), [workAll])
  // the message column as wide as the person's chat width at their text size (lib/chatWidth.ts)
  useTextSize()
  const workRoom = workCardRoom(areaW, chatColumnPx(me.user.prefs.chatWidth ?? 'default', rootFontPx()))
  const workCanFloat = workRoom.floats && !threadRoot && !phone
  const workFloating = !!workData && workCanFloat && !workFolded
  const workShift = workFloating ? workRoom.shift : 0
  // the bottom chips sit on the message column's middle, which the floating card moves left by half its shift
  const chipsAt = workShift ? { left: `calc(50% - ${workShift / 2}px)` } : undefined
  const draft = useWideningDraft((s) => s.draft)
  const backToSharing = !!focusAnswer && phone && !!draft?.left && freshDraft(draft)
  // the AI's open question in this chat (the message box answers it), and cards only their own buttons answer
  const question = useChats((s) => composerQuestion(s.requests, chatId))
  const choosing = useChats((s) => choiceWaiting(s.requests, chatId))
  // (a message waiting for its files to upload has no turn yet: the box works as usual meanwhile, and a message sent then
  // goes after it: store/chats.ts deliver)
  const waitsForFiles = (m: ViewMessage) => !!m.local && (!!m.local.uploads?.length || !!m.local.afterUploads)
  const sendingNow = messages.some((m) => m.local?.state === 'sending' && !waitsForFiles(m))
  // a message of mine waits here for its files (or behind one that does): what I send next goes after it, the same way
  const busy = !!running || sendingNow
  const rowsBusy = rowButtonsWait(messages, { readOnly, othersTurn })
  /** who asked the question an answer answers (a shared chat: edit, regenerate and "send to a room" are for one's own) */
  const askedBy = (m: { parentId: string | null }) => messages.find((x) => x.id === m.parentId)?.author?.id
  const mine = (id: string | undefined) => !shared || id === me.user.id
  // a side chat's header: "Send to a conversation" with my newest finished answer, its room picked (ShareToRoom)
  const [sendingLatest, setSendingLatest] = useState<{ id: string; content: string } | null>(null)
  const latestMine = sideRoomId && shareable && inSideRoom && !chat?.deletedAt ? [...messages].reverse().find((m) => m.role === 'assistant' && m.status === 'done' && !!m.content && !m.withheld && mine(askedBy(m))) : undefined
  // a shared chat: the running answer is mine to stop only when I asked; someone else's turn holds the box instead
  const runningMine = shared ? (!!running && mine(askedBy(running))) || sendingNow : busy

  // a shared chat: someone else's turn started or ended. Their question is not sent to the others as an event: the
  // messages are read again, so it appears with the answer's text so far, and the answer's live text, steps and end
  // follow as events (docs/decisions/20261118-shared-chat-live-answers.md); read again at the end too, in case one was
  // missed
  const othersTurnNow = !!othersTurn
  const wasOthersTurn = useRef<boolean | null>(null)
  useEffect(() => {
    if (!chat) return
    const before = wasOthersTurn.current
    wasOthersTurn.current = othersTurnNow
    if (before !== null && before !== othersTurnNow) void loadThread(chatId).catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chat, othersTurnNow])

  // screen readers: "answer in progress" → "answer done", never the streaming text itself
  const wasRunning = useRef<string | null>(null)
  useEffect(() => {
    if (running && !wasRunning.current) announce(t('chat.answering'))
    if (!running && wasRunning.current) {
      // how the answer ended: a failed or stopped answer is not "complete"
      const endedMessage = messages.find((m) => m.id === wasRunning.current)
      const ended = endedMessage?.status
      // an answer that paused at the per-answer limit says so (and that it can continue), not "complete"
      announce(endedMessage?.stopReason && ended === 'done' ? t('chat.limit.title') : t(ended === 'error' ? 'chat.answerFailed' : ended === 'stopped' ? 'chat.stopped' : 'chat.answerDone'))
    }
    wasRunning.current = running?.id ?? null
  }, [running, messages, announce, t])

  // a group chat: Trina's answer ended while its start is out of sight (people kept talking under it, or I scrolled
  // away): "Trina answered ↑" over the box takes me to where it started (it stays there)
  const runningId = running?.id ?? null
  const wasRunningId = useRef<string | null>(null)
  useEffect(() => {
    const was = wasRunningId.current
    wasRunningId.current = runningId
    if (!groupView || !was || runningId === was) return
    const el = scroller.current?.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(was)}"]`)
    const box = scroller.current?.getBoundingClientRect()
    if (!el || !box) return
    const r = el.getBoundingClientRect()
    if (r.top < box.top || r.top > box.bottom - 40) setAnsweredChip(was)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runningId, groupView])
  const toAnswered = () => {
    const el = answeredChip ? scroller.current?.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(answeredChip)}"]`) : null
    setAnsweredChip(null)
    if (!el) return
    stick.current = false
    el.scrollIntoView({ block: 'start' })
    list.reanchor()
    setJumped(true)
  }

  // keep following the answer while the reader is at the bottom
  const last = messages.at(-1)
  useLayoutEffect(() => {
    list.follow()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages.length, last?.content.length, last?.steps.length])
  // back in a chat whose messages are still in memory, left with the reader part way up and nothing new since: the same
  // message in the same place, before the first frame shows (at the bottom, or when its end changed: the newest, as on
  // any open)
  const [place] = useState(() => {
    const kept = chatPlace(chatId), th = useChats.getState().threads[chatId]
    return kept && th && kept.last === chatEnd(th.messages) ? kept : null
  })
  useLayoutEffect(() => {
    const el = scroller.current
    if (place && el?.clientHeight && restorePlace(el, el.querySelector(`[data-message-id="${place.messageId}"]`), place.offset)) stick.current = false
    // leaving: where the reader is now, for the next time
    return () => {
      const at = scroller.current
      const left = at ? listPlace(at, CHAT_ROW, (row) => row.getAttribute('data-message-id'), stick.current) : null
      keepChatPlace(chatId, left && { ...left, last: chatEnd(useChats.getState().threads[chatId]?.messages ?? []) })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const onScroll = async () => {
    const el = scroller.current
    if (!el) return
    list.onScroll()
    setScrolled(el.scrollTop > 0)
    const far = farFromBottom(el)
    setAway(far)
    // back at the end: "Back to latest" and "Trina answered" have done their part
    if (!far) { setJumped(false); setAnsweredChip(null) }
    // at the top: the next older page of the list the timeline starts at (a group chat: the conversation or the people
    // messages, lib/groupChat.ts olderToLoad; else the conversation)
    if (el.scrollTop >= 200 || olderBusy) return
    const which = thread.nextCursor ? 'conversation' : null
    if (!which) return
    setOlderBusy(true)
    // the message in sight stays where it is (lib/stickToBottom.ts holdPlace)
    const keep = holdPlace(el, CHAT_ROW, list.reanchor)
    await loadOlder(chatId).catch(() => {})
    requestAnimationFrame(keep)
    setOlderBusy(false)
  }

  const fail = (e: unknown) => toast({ level: 'error', text: errorText(e, locale, t('error.network')) })

  // an edit or a new answer goes ahead at once (docs/decisions/20261123-ask-registry-findings.md, decision 10); when the
  // part it replaces saved files, one line above the box says they stay as they are
  const [branchNote, setBranchNote] = useState(false)
  const noteBranch = (fromId: string) => setBranchNote(savedFilesFrom(messages, fromId))

  const stopIfRunning = async () => {
    if (running) await stop(chatId).catch(() => {})
  }

  /** with: another engine / model ("retry with another model", people allowed to pick only) */
  const onRegenerate = async (m: ViewMessage, with_?: EnginePick) => {
    noteBranch(m.id)
    stick.current = true
    try {
      await stopIfRunning()
      await regenerate(chatId, m.id, choose && with_ ? with_ : undefined)
    } catch (e) {
      fail(e)
    }
  }
  const onEdit = async (m: ViewMessage, text: string) => {
    noteBranch(m.id)
    stick.current = true
    try {
      await stopIfRunning()
      await edit(chatId, m.id, text, m.attachments)
    } catch (e) {
      fail(e)
    }
  }
  const onSelectBranch = (id: string) => void selectBranch(chatId, id).catch(fail)

  /** `uploads`: files still uploading (lib/sendUploads.ts), handed over by the box: the message shows at once and is posted
   * once they are up (docs/decisions/20261210-send-while-uploading.md) */
  const onSend = async (text: string, attachments: Attachment[], provenance: Provenance, uploads?: string[]) => {
    stick.current = true
    setBranchNote(false)
    const author = { id: me.user.id, name: me.user.name }
    // a group chat's quote and mentions for this send; a message that has to wait keeps them in the queue (AddQueuedBody)
    const extra = takeExtra()
    const said = { ...(extra.replyTo ? { replyTo: extra.replyTo } : {}), ...(extra.mentions?.length ? { mentions: extra.mentions } : {}) }
    const queue = useSendQueue.getState()
    const waiting = queue.queues[chatId]
    // an answer is running (or messages already wait): this one waits too and goes when the answer is done. A shared
    // chat: also while someone else's question is answered, or someone else's messages wait (theirs go first)
    if (busy || waiting?.items.length || (shared && (othersTurn || shared.waiting))) {
      // files still uploading: it shows now and is posted once they are up; the server then turns it away while an
      // answer runs (409) and it waits under it like any other, with all its files (the waiting list holds only
      // finished files)
      // A message sent while one of mine still waits for its files goes the same way, after it (store/chats.ts deliver):
      // the waiting list would send it first
      const behindFiles = messages.some((m) => m.local?.state === 'sending' && waitsForFiles(m))
      if (uploads?.length || behindFiles) {
        await send({ chatId, content: text, provenance, attachments, author, ...(uploads?.length ? { uploads } : {}), ...extra, onConflict: (_e, all) => waitBehind(text, all, author, provenance, said) })
        return
      }
      // nothing runs, but earlier messages were paused (stopped / failed answer): sending now takes them along, in order
      if (!busy && waiting?.paused) return queue.sendNow(chatId, { content: text, attachments, author, provenance, ...said })
      // my answer waits on a card of its own (a check only its buttons answer): typing instead is a "no", as in Claude
      // Code. The send reaches the server, which ends that wait (409, ChatRuntime.askerTyped); the message then waits
      // under the answer like any other and goes as soon as it ended
      if (busy && !othersTurn && !waiting?.items.length && choiceWaiting(useChats.getState().requests, chatId)) {
        await send({ chatId, content: text, provenance, attachments, author, ...extra, onConflict: (_e, all) => waitBehind(text, all, author, provenance, said) })
        return
      }
      try {
        queue.enqueue(me.user.id, chatId, { content: text, attachments, author, provenance, ...said })
      } catch (e) {
        if (e instanceof QueueFull) throw new Error(t('outbox.full'))
        throw e
      }
      announce(t('outbox.waitingOne'))
      return
    }
    if (shared) return sendShared(text, attachments, author, provenance, extra, uploads)
    // an answer began a moment ago that this window has not heard of yet (a card pressed in another window or on the
    // phone: docs/decisions/20261128-stale-approval-cards.md "The race"): the server turns the message away (409) and it
    // waits under that answer like any message sent during one, never "not sent"
    await send({ chatId, content: text, provenance, attachments, author, ...(uploads?.length ? { uploads } : {}), onConflict: (_e, all) => waitBehind(text, all, author, provenance, said) })
  }
  /** a message the server turned away because an answer runs: it waits and goes when that answer is done */
  const waitBehind = (text: string, attachments: Attachment[], author: { id: string; name: string }, provenance: Provenance, said: { replyTo?: ReplyTo; mentions?: string[] } = {}) => {
    try {
      useSendQueue.getState().enqueue(me.user.id, chatId, { content: text, attachments, author, provenance, ...said })
      announce(t('outbox.waitingOne'))
    } catch {
      // too many waiting already: the text goes back into the box, with the reason
      // the text back in the box, with what of it the app wrote
      composer.current?.prepareDraft(text, provenance.kind === 'app' ? text : provenance.kind === 'prefilled' ? provenance.base : '')
      toast({ level: 'warn', text: t('outbox.full') })
    }
    void loadThread(chatId).catch(() => {})
  }

  /** A shared chat with nothing running or waiting. Someone else's question began a moment ago, or their messages wait
   * (409 shared_chat_busy / shared_chat_next): the message waits under the conversation like any sent during an answer.
   * Another refusal (safe operations, a computer file) takes the message back and keeps the text in the box with the
   * reason; the chat is read again, so the box says whose turn it is. */
  const sendShared = async (text: string, attachments: Attachment[], author: { id: string; name: string }, provenance: Provenance, extra: { replyTo?: ReplyTo; quote?: ReplyQuote; mentions?: string[] } = {}, uploads?: string[]) => {
    const clientMessageId = uuidv7()
    const r = await send({ chatId, content: text, provenance, attachments, author, clientMessageId, ...extra, ...(uploads?.length ? { uploads } : {}) })
    const refused = (e: unknown): Error | null => {
      if (!refusalReason(e) && !isApiError(e, 'conflict')) return null // shown on the message ("not sent", send again)
      const local = useChats.getState().threads[chatId]?.messages.find((m) => m.local?.clientMessageId === clientMessageId)
      // (its files as it holds them now: the ones that were still uploading when it was sent are up by then)
      if (local) attachments = local.attachments
      if (local) discardLocal(chatId, local.id)
      const reason = isApiError(e, 'conflict') ? e.body.params?.reason : null
      // (no reason: my own answer began a moment ago in another window, a card pressed there; it waits the same way)
      if (reason === 'shared_chat_busy' || reason === 'shared_chat_next' || !reason) {
        try {
          useSendQueue.getState().enqueue(me.user.id, chatId, { content: text, attachments, author, provenance, ...(extra.replyTo ? { replyTo: extra.replyTo } : {}), ...(extra.mentions?.length ? { mentions: extra.mentions } : {}) })
          announce(t('outbox.waitingOne'))
          void api.call(API.getChat, { params: { id: chatId } }).then((c) => { setChat(c); upsertChat(c) }, () => {})
          return null
        } catch { /* too many waiting: the box keeps the text with the reason below */ }
      }
      void api.call(API.getChat, { params: { id: chatId } }).then((c) => { setChat(c); upsertChat(c) }, () => {})
      const key = refusalKey(e, 'chat')
      return new Error(key ? t(key) : errorText(e, locale, t('error.network')))
    }
    // Trina is updating: the message waits on screen with its note and goes when the server is back (store/chats.ts),
    // so the box is free again now; a refusal after the update says why in a notice (the box may hold new text by then)
    // files still uploading: the box is free again now as well; a refusal once they are up says why in a notice
    if (uploads?.length) {
      r.sent.catch((e: unknown) => {
        const err = refused(e)
        if (!err) return
        // the words back in the box, when it holds nothing new meanwhile (the files went with the message: send them again)
        if (!readDraft(me.user.id, chatId).trim()) composer.current?.prepareDraft(text, provenance.kind === 'app' ? text : provenance.kind === 'prefilled' ? provenance.base : '')
        toast({ level: 'warn', text: err.message })
      })
      return
    }
    const first = await Promise.race([r.sent.then(() => null, (e: unknown) => ({ e })), untilWaitingForUpdate(chatId, clientMessageId, r.sent)])
    if (first === 'updating') {
      r.sent.catch((e: unknown) => { const err = refused(e); if (err) toast({ level: 'warn', text: err.message }) })
      return
    }
    const err = first ? refused(first.e) : null
    if (err) throw err
  }

  /** The box of a group chat (docs/decisions/20261210-group-chat-at-only.md): where the send goes (shared
   * chat-send-route.ts: to Trina only with "@Trina" in the text, else to people), the people its "@"s
   * mention, and a hint to me alone for an "@name" of someone who cannot see the chat. To people: saved at once, even
   * while Trina works (store/peopleMessages.ts); to Trina: the conversation's own way (onSend), with the quote. A guest
   * whose AI is off writes to people only. */
  const onBoxSend = async (text: string, attachments: Attachment[], provenance: Provenance, plain?: string, uploads?: string[]) => {
    if (!groupView) return onSend(text, attachments, provenance, uploads)
    // a guest whose AI is off: the box is a comment box (on the newest answer, else on the chat)
    if (guestNoAi) { postComment(plain ?? text, attachments, undefined, uploads); return }
    // the box always asks Trina (docs/decisions/20261211-comments-under-answers.md); a typed "@name" of someone who sees
    // the chat still makes their notice, and one of someone who does not is a hint to me alone
    const shown = plain ?? text
    setOutside(mentionsOutside(shown, usePeople.getState().people ?? [], audience, me.user.id, []))
    const mentions = mentionIds(shown, audience, me.user.id)
    sendExtra.current = mentions.length ? { mentions } : null
    await onSend(text, attachments, provenance, uploads)
  }
  /** A comment (people's talk: under an answer, or on the chat itself when `answerId` is null; default the newest
   * answer, else the chat): saved at once, its "@" people told */
  // (`uploads`: files still uploading, handed over by the box: it is posted once they are up)
  const postComment = (words: string, attachments: Attachment[] = [], answerId: string | null | undefined = undefined, uploads?: string[]) => {
    const content = words.trim() ? words : ''
    if (!content && !attachments.length && !uploads?.length) return
    const under = answerId === undefined ? ([...messages].reverse().find((m) => m.role === 'assistant' && !m.local && !m.withheld)?.id ?? null) : answerId
    void usePeopleMessages.getState().send({ author: { id: me.user.id, name: me.user.name }, chatId, content, mentions: mentionIds(content, audience, me.user.id), ...(mentionsAllIn(content, { people: audience, meId: me.user.id, comment: true, everyone }) ? { mentionsAll: true } : {}), answerId: under, ...(attachments.length ? { attachments } : {}), ...(uploads?.length ? { uploads } : {}) })
    return under
  }
  /** "댓글로 남길까요?" above the box: the words as a comment under the answer whose comments are open (the chat's own
   * when those are), else under the newest answer; its toast's "View" opens that answer's comments */
  const commentFromBox = (text: string, clear: () => void) => {
    const open = commentsFor === 'chat' ? null : commentsFor && messages.some((m) => m.id === commentsFor && m.role === 'assistant' && !m.local && !m.withheld) ? commentsFor : undefined
    const under = postComment(text, [], open)
    if (under === undefined) return
    clear()
    toast({ level: 'success', text: t('chat.comments.posted'), action: { label: t('chat.comments.view'), run: () => openComments(under ?? 'chat') } })
  }
  /** a tap on a quote: the original, lit for a moment (older pages read as needed), and "Back to latest" */
  const jumpTo = async (q: ReplyQuote) => {
    for (let tries = 0; tries < 8; tries++) {
      const el = scroller.current?.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(q.id)}"]`)
      if (el) {
        el.scrollIntoView({ block: 'center' })
        stick.current = false
        list.reanchor()
        // lit for about 2 s (index.css [data-flash]; a link's answer has no look, a quote's original does)
        flash(el)
        setJumped(true)
        return
      }
      const conv = useChats.getState().threads[chatId]?.nextCursor
      if (!conv) break
      setOlderBusy(true)
      try { await loadOlder(chatId) } catch { break } finally { setOlderBusy(false) }
      await new Promise((r) => requestAnimationFrame(() => r(null)))
    }
    toast({ level: 'info', text: t('chat.group.quoteGone') })
  }

  /** Sent from the message box while the AI waits for the answer to its question: the text answers it, like the card's
   * own box ("Other" in Claude Code). On a question with several answers the options ticked on the card go along. */
  const onAnswer = async (requestId: string, text: string, provenance: Provenance) => {
    // the question the box named, never another one that opened meanwhile
    const q = useChats.getState().requests[requestId]
    // the card closed in the moment before (answered in another window, timed out): the text goes like any message
    if (q?.request.kind !== 'ask_user' || q.request.origin === 'server') return onSend(text, [], provenance)
    const max = answerTooLong(q.request, text)
    if (max) throw new Error(t('composer.answerTooLong', { n: max.toLocaleString(locale) }))
    stick.current = true
    await useChats.getState().answer(requestId, { kind: 'ask_user', answer: composerAnswer(q.request, picksOf(requestId), text), provenance })
  }

  /** "이어서 하기" under an answer that paused at the per-answer limit: a plain message in this chat; the server tells
   * the AI where it stopped (server/src/chat/prompt.ts continuationBlock) and usage counts as for any message */
  const onContinue = () => {
    composer.current?.focus()
    onSend(t('chat.limit.message'), [], APP).catch(fail)
  }

  /** the picker shows the new engine / model at once; a refusal puts it back with one toast (lib/optimistic.ts) */
  const onEngine = async (e: EngineChoice) => {
    if (!chat) return
    type Pick = { engine: EngineId; model: string | null; effort: Effort | null; updatedAt: string }
    // the depth stays the chat's own when only the model changes (EngineChoice.effort undefined)
    const effort = e.effort !== undefined ? e.effort : chat.effort ?? null
    await changeChat<Pick>({
      chat,
      field: 'engine',
      from: { engine: chat.engine, model: chat.model, effort: chat.effort ?? null, updatedAt: chat.updatedAt },
      to: { engine: e.engine ?? chat.engine, model: e.model ?? null, effort, updatedAt: new Date().toISOString() },
      apply: (c, v) => ({ ...c, ...v }),
      send: () => api.call(API.updateChat, { params: { id: chatId }, body: { engine: e.engine, model: e.model ?? null, ...(e.effort !== undefined ? { effort: e.effort } : {}) } }),
      confirmed: (c) => ({ engine: c.engine, model: c.model, effort: c.effort ?? null, updatedAt: c.updatedAt }),
      onShown: setChat,
    })
  }

  // the person's own words: the place in words (전사 공유 › 영업 › 보고서.md) and "my folder", which the AI is told is
  // users/<their id> (server/src/chat/prompt.ts); no raw path or id in their message
  const askOwnFolder = (path: string) => {
    if (busy) return
    composer.current?.prepareDraft(path ? t('files.summary.askOwnFolderPromptFiles', { path: folderWords.path(path, ' › ') }) : t('files.summary.askOwnFolderHiddenPromptFiles'))
  }

  // threads on a shared chat's answers (docs/decisions/20261116-chat-answer-threads.md): opened from this chat it is one
  // step back from it (‹, ✕, Esc, the browser's back); from a link or a notice it closes to the chat in its place. One
  // thing beside the chat at a time: a thread closes a file or artifact panel, and one of those closes the thread
  const fromChat = !!(location.state as { fromChat?: boolean } | null)?.fromChat
  // what opened the thread (the line under the answer; old threads are read-only): closing it puts the focus back there, never
  // on the page (QA TC-3888); a thread opened from a link goes back to its answer's line
  const opener = useRef<{ id: string; button: boolean } | null>(null)
  const focusBack = useRef(true)
  const lastThread = useRef(threadRoot)
  useEffect(() => {
    const was = lastThread.current
    lastThread.current = threadRoot
    if (!was || threadRoot) return
    const back = focusBack.current
    focusBack.current = true
    if (!back) return
    requestAnimationFrame(() => {
      const row = scroller.current?.querySelector(`[data-message-id="${CSS.escape(was)}"]`)
      const pick = (id: string) => row?.querySelector<HTMLElement>(`[data-testid="${id}"]`) ?? null
      focusInPlace(pick('chat-thread-line'))
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [threadRoot])
  const openThread = (id: string, focus: boolean) => {
    opener.current = { id, button: focus }
    closeSidePanel()
    navigate(`/c/${chatId}/t/${id}`, { replace: !!threadRoot, state: { fromChat: threadRoot ? fromChat : true, focus, here: true } })
  }
  // a thread opened from outside this chat (an Activity row, a push tap, a link): the chat goes to the answer it is under
  // and marks it (`data-focused`, no look: only the place) for a moment, reading older pages to find it (lib/linkedAnswer.ts); one opened
  // here leaves it as it was
  const lightAnswer = async (id: string) => {
    const find = () => scroller.current?.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(id)}"]`)
    let el = find()
    // a group chat whose people messages start after it: they read back to it first
    const at = !el ? useChats.getState().threads[chatId]?.messages.find((x) => x.id === id)?.createdAt : undefined
    if (at && (await reachPeopleBack(at))) { await nextFrame(); el = find() }
    if (!el) return
    // at once, not in the next frame: a scroll event of the list's own jump to its bottom, still on its way, would make it
    // follow the bottom again first (onListScroll near the bottom), and the answer would be pushed out of sight. Then the
    // browser's scroll anchoring on again, so what grows later (a picture, the chat narrowing beside the thread) keeps it
    // in place
    el.scrollIntoView({ block: 'center' })
    stick.current = false
    list.reanchor()
    el.setAttribute('data-focused', '')
    setTimeout(() => el.removeAttribute('data-focused'), 2400)
  }
  const openedHere = !!(location.state as { here?: boolean } | null)?.here
  const linked = linkedAnswer(threadRoot, openedHere)
  const linkedAt = useRef<{ id: string | null; tries: number; done: boolean }>({ id: null, tries: 0, done: false })
  useEffect(() => {
    if (linkedAt.current.id !== linked) linkedAt.current = { id: linked, tries: 0, done: false }
    const now = linkedAt.current
    if (!linked || now.done || loading || loadError || olderBusy) return
    const step = linkedStep({ id: linked, ids: messages.map((m) => m.id), hasOlder: !!thread.nextCursor, tries: now.tries })
    if (step === 'older') {
      now.tries += 1
      setOlderBusy(true)
      void loadOlder(chatId).catch(() => { now.done = true }).finally(() => setOlderBusy(false))
      return
    }
    now.done = true
    if (step === 'show') void lightAnswer(linked)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linked, loading, loadError, olderBusy, messages.length, thread.nextCursor])
  // a phone: the thread was over the chat, so the chat goes to that answer (lit) when the thread closes
  const lastLinked = useRef<string | null>(null)
  useEffect(() => {
    const was = lastLinked.current
    lastLinked.current = linked
    if (linked || !was || !phone) return
    requestAnimationFrame(() => void lightAnswer(was))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linked])
  const closeThread = useCallback(() => {
    if (fromChat) navigate(-1)
    else navigate(`/c/${chatId}`, { replace: true })
  }, [fromChat, navigate, chatId])
  const sidePanel = useSidePanel()
  useEffect(() => {
    // (the panel that opened takes the focus, not the answer)
    if (sidePanel && threadRoot) { focusBack.current = false; closeThread() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sidePanel])
  // a shared chat of a project in the trash, to one of its members: the server says so (and only to them), and the page
  // says what the project's page says (QA TC-1060)
  if (loadError && isApiError(loadError, 'not_found') && loadError.body.params?.reason === 'project_in_trash' && typeof loadError.body.params.projectId === 'string')
    return <ChatOfTrashedProject projectId={loadError.body.params.projectId} />
  // a shared chat of a project I was taken out of (or left): its name, plainly (QA TC-1067)
  const goneFrom = loadError ? noLongerMemberOf(loadError) : null
  /** One row of the timeline: a question or an answer, the same components in every chat (private, shared, project:
   * docs/decisions/20261211-one-chat-stream.md). Someone else's question shows their name and face above it. */
  const rowOf = (item: TimelineItem<ViewMessage>) => {
    if (item.kind === 'people') return null
    const { m, i } = item
    if (m.role === 'user')
      return (
        <ViewerMeta key={m.id} sender={{ kind: 'user', user: m.author ?? (shared ? null : me.user) }} at={m.createdAt}>
          <UserMessage m={m} chatId={chatId} busy={rowsBusy} onEdit={onEdit} onSelectBranch={onSelectBranch} {...questionRowProps(m, { meId: me.user.id, shared: !!shared, readOnly, sideChat: !!chat?.sideRoomId, messages })}
            onJump={(q: ReplyQuote) => void jumpTo(q)} />
        </ViewerMeta>
      )
    const prevAssistant = messages.slice(0, i).reverse().find((x) => x.role === 'assistant')
    const switchedFrom = prevAssistant?.engine && m.engine && prevAssistant.engine !== m.engine ? (prevAssistant.engine as EngineId) : null
    return (
      <ViewerMeta key={m.id} sender={{ kind: 'ai' }} at={m.createdAt}>
        <AssistantMessage m={m} chatId={chatId} isLast={i === messages.length - 1} resumedAfter={!!messages[i + 1]?.resumed} busy={rowsBusy} switchedFrom={switchedFrom} onRegenerate={onRegenerate} retryWith={choose ? { engines, models } : undefined} onSelectBranch={onSelectBranch} onAskOwnFolder={askOwnFolder} onContinue={chat?.deletedAt || readOnly || !mine(askedBy(m)) ? undefined : onContinue} shareable={shareable && mine(askedBy(m))} shareRoomId={chat?.sideRoomId ?? undefined} canRegenerate={!readOnly && !guestNoAi && mine(askedBy(m))} ownAnswer={mine(askedBy(m))} canSuggest={!shared} onThread={shared && !chat?.sideRoomId ? (focus) => openThread(m.id, focus) : undefined} reportConversation={!shared && !chat?.projectId && !chat?.sideRoomId && mine(askedBy(m))}
          comments={groupView ? { summary: commentSummaryOf(m), onComment: canComment || commentSummaryOf(m) ? (write) => openComments(m.id, write) : undefined } : undefined}
          onNewChat={chat && forkKind && !readOnly && !guestNoAi ? () => forkHere(chat, m.id) : undefined} newChatInRow={groupView} />
        {/* the one line about the person's own Chrome (lib/chromeTip.ts): the newest answer, or the one it stays under */}
        {(i === messages.length - 1 || m.id === chromeTipMsg) && !chat?.deletedAt && (
          <ChromeTip answer={m} question={m.parentId ? messages.find((x) => x.id === m.parentId)?.content : undefined} newest={i === messages.length - 1}
            ownChat={!shared && !chat?.projectId && !chat?.sideRoomId && mine(askedBy(m))} confidential={!chat || !!chat.confidential || !!me.server.allChatsConfidential} />
        )}
      </ViewerMeta>
    )
  }

  if (goneFrom)
    return (
      <div className="flex h-full flex-col justify-center" data-testid="chat-not-found" data-gone="">
        <EmptyState screen title={isolate(locale, 'projects.noLongerMember', { name: goneFrom }, ['name'])}>
          <Link to="/projects" className="mt-1 inline-block font-medium text-accent-text underline">
            {t('projects.title')}
          </Link>
        </EmptyState>
      </div>
    )
  // a chat someone shared with me, and I was taken out (or left its group): while it was open, or its link opened later
  // (the server says so only to someone who was in it: QA TC-2009). What I was typing there stays, with Copy (TC-2032)
  if (loadError && isApiError(loadError, 'not_found') && (wasSharedWithMe.current || noLongerSharedWith(loadError)))
    return <NoLongerShared userId={me.user.id} chatId={chatId} />
  // a teammate's link to a chat I am not in: Ask for access when the chat can be shared with me (QA TC-4185,
  // docs/decisions/20261116-chat-project-ask-access.md); else, and for an address that was never a chat, the one page
  // (the owner and admins: that page when no ask is possible, with its "add yourself in Projects" line)
  if (loadError && isApiError(loadError, 'not_found'))
    return <LinkAskAccess kind="chat" id={chatId} staff={isAdmin(me)} onOpen={() => { setLoading(true); void load() }} fallback={
      <div className="flex h-full flex-col justify-center" data-testid="chat-not-found">
        <EmptyState screen title={t('chat.notFound')}>
          {/* one text for every chat that cannot be opened (a chat only its creator sees, one deleted, one of a project
              I am not in): the server answers each with the same 404, so the page tells nothing about this one; the
              likely case, a teammate's link to a chat still private to them, says what to ask for (QA TC-919, TC-948;
              docs/DECISIONS.md "Team project chats shared by default") */}
          {/* a guest: no one can share a chat with them, so not "ask them to share it" but what a guest opens (QA TC-b4s s2) */}
          <p className="mb-1 break-keep" data-testid="chat-not-found-why">{t(guestHere ? 'chat.notFoundGuest' : 'chat.notFoundWhy')}</p>
          {/* the owner and admins: a chat of a project they are not in is "not found" too (its contents are its members',
              docs/DECISIONS.md "Project contents only for members"); the same line for every missing chat, so it tells
              nothing about this one */}
          {isAdmin(me) && (
            <p className="mb-1" data-testid="chat-not-found-manage">
              {/* "Projects" is the way there (a phone has no back button here) */}
              {t('chat.notFoundManage', { projects: SLOT }).split(SLOT).map((part, i) => (
                <Fragment key={i}>
                  {i > 0 && (
                    <Link to="/projects" className="font-medium text-accent-text underline" data-testid="chat-not-found-projects">
                      {t('projects.title')}
                    </Link>
                  )}
                  {part}
                </Fragment>
              ))}
            </p>
          )}
          {/* a guest without AI asks nobody: their home instead (QA TC-b4s s2) */}
          <Link to="/" className="mt-1 inline-block font-medium text-accent-text underline" data-testid="chat-not-found-home">
            {guestAiOff ? t('notFound.home') : t('sidebar.askAi', { name: aiName(t) })}
          </Link>
        </EmptyState>
      </div>
    } />

  return (
    <div className="flex h-full" data-testid="chat-page">
    <FileDropZone className={clsx('flex h-full min-w-0 flex-1 flex-col', (threadRoot || (commentsFor && groupView)) && chat && 'max-md:hidden')} empty={chat?.deletedAt ? t('drop.trashed') : undefined} data-testid="chat-drop">
      {backToSharing && (
        <div className="flex h-11 shrink-0 items-center border-b border-line bg-surface px-1">
          {/* like the system Back: the screen that opened the dialog, which opens it again on the list (WideningDraftHost) */}
          {/* (a chat's own Share dialog opened its answer on the same screen, which a phone replaces: back to its address) */}
          <button type="button" onClick={() => (draft!.from.split('?')[0] === `/c/${chatId}` ? navigate(draft!.from, { replace: true }) : window.history.length > 1 ? navigate(-1) : navigate(draft!.from))} className="touch-hit inline-flex h-11 items-center gap-1 rounded-md px-2 text-sm font-medium text-accent-text hover:bg-hover" data-testid="back-to-sharing">
            <ChevronLeft size={18} aria-hidden />{t('share.widenList.back')}
          </button>
        </div>
      )}
      {/* like the top of a Claude chat: the project it is in, then its name, which opens rename and delete. On a phone
          it is the only bar (Layout drops its own here): ‹ back (where I came from, else the 트리나 tab: lib/back.ts,
          whose box is the new chat), the name and Share. No ✦: this already is a chat with Trina, and a computer's
          header never had one; ✦ in a header is a room's side chat (docs/decisions/20261118-phone-trina-button-in-ai-chats.md). */}
      {/* 48px, one line (a phone shows no "Shared by" line: its people icon opens who sees it, whose list says who started
          it; QA 12-11 the line ran into the first message) */}
      <div className={clsx('flex h-12 shrink-0 items-center gap-2 border-b px-4 transition-colors duration-150 max-md:gap-1 max-md:px-1', scrolled ? 'border-line' : 'border-transparent')} data-testid="chat-bar" data-scrolled={scrolled || undefined}>
        <Tooltip label={t('tabs.back')}>
          <Link to="/" replace onClick={backLink} aria-label={t('tabs.back')} className="inline-flex items-center justify-center rounded-md p-3 text-muted hover:bg-hover hover:text-ink md:hidden" data-testid="chat-back">
            <ChevronLeft size={20} aria-hidden />
          </Link>
        </Tooltip>
        {/* someone else's chat shared with me by name or group: who shared it, after the title (a computer) */}
        <div className="flex min-w-0 flex-1 items-center justify-center">
        <div className="flex min-w-0 flex-1 items-center justify-center gap-1 text-sm md:justify-start">
          {/* a computer: "Project / Title"; a phone gives the title the room, its project is in the title's menu (QA 12-11) */}
          {!phone && <ChatProjectCrumb projectId={projectId} />}
          {chat && !chat.deletedAt ? (
            <ChatTitleMenu
              chat={chat}
              title={title}
              project={phone && crumbProject ? { name: crumbProject.name, onOpen: () => navigate(`/projects/${crumbProject.id}`) } : undefined}
              {...(phoneGroup ? { more: { request: moreAsk, back: () => document.querySelector<HTMLElement>('[data-testid="chat-more"]')?.focus() } } : {})}
              // a phone's group chat: its project's room in its ⋯ (who sees it: the header's faces; without faces to tap,
              // a server where every chat is confidential, "볼 수 있는 사람" here)
              whoSees={phoneGroup && openWho && !stack ? { label: shared!.audienceHidden ? t('chat.share.withAccess') : t('chat.whoSeesMenu', { n: shared!.audience }), onOpen: openWho } : undefined}
              onRoom={phoneGroup && projectRoom.on ? () => void projectRoom.open() : undefined}
              // a chat shared with people (mine or one I only see): the header's faces open its who-sees dialog, and
              // "Copy link" is there (one place for it); a project chat's faces open its members, so it stays in ⋯.
              // No pin here: the chat list's ··· and long press have it (docs/decisions/20261212-ux-cuts-chat.md)
              // (only where the header has a way to that dialog: a phone's group chat shows no faces when none were read)
              linkInShare={people && !!openWho && !(phoneGroup && !stack)}
              // after the title menu has closed and given the keyboard back (a menu opened in the same moment closes with it)
              // (only a group chat; a room's side chat keeps its Mute)
              onNotify={groupView ? () => requestAnimationFrame(() => setNotifyAsk((n) => n + 1)) : undefined}
              // a shared chat: "이 채팅의 댓글", every comment by answer (docs/decisions/20261211-comments-under-answers.md)
              onComments={groupView ? openAllComments : undefined}
              // a phone's group chat has no work card: its ⋯ says how many comments and files, the files as a sheet (none:
              // no entry, never "(0)"). Any other chat on a phone has the header's work card button for its files
              // (review of #1406: no second way to the same list)
              {...(phoneGroup ? { ...(workAll?.comments?.count ? { commentsCount: workAll.comments.count } : {}), ...(workAll?.files.length ? { files: { n: workAll.files.length, onOpen: () => requestAnimationFrame(() => setFilesSheet(true)) } } : {}) } : {})}
              onMute={chat.sideRoomId ? () => void actions.toggleMute(chat, setChat) : undefined}
              onRename={rights.creator ? () => void actions.rename(chat, setChat) : undefined}
              onMove={rights.canMove ? () => setMovingProject(true) : undefined}
              onDelete={rights.canDelete ? () => void actions.remove(chat) : undefined}
              // a fork of this chat, only mine, with the conversation so far (a shared chat: "Continue in a chat only you
              // see", in its project; a chat shared with people: outside projects), the AI going on from it. Refused for
              // a shared chat (an older server, a guest where they may not start one): the old way, my last question in a
              // new chat's box. Not before an answer has finished here
              onFork={messages.some((m) => m.role === 'assistant' && m.status === 'done') ? () => forkHere(chat) : undefined}
              // a fork under a chat in my history: to the top of it (its "이어 왔어요" line stays)
              onDetach={rights.creator ? () => void actions.detachFork(chat, setChat) : undefined}
              onHide={() => void actions.hide(chat)}
              onLeave={() => void actions.leave(chat)}
            />
          ) : (
            <h1 className="min-w-0 truncate px-1.5 font-medium text-ink" data-testid="chat-title">
              {title}
            </h1>
          )}
          {/* the title menu's "Notifications": my level for this chat (a menu with no button of its own) */}
          {chat && !chat.deletedAt && groupView && (
            <span className="relative">
              <ChatNotifyMenu chat={chat} openRequest={notifyAsk} onShown={setChat} focusBack={() => document.querySelector<HTMLElement>(`[data-testid="${phoneGroup ? 'chat-more' : 'chat-menu'}"]`)?.focus()} />
            </span>
          )}
          {/* my own level there, off or mentions: a small mark after the title */}
          {chat && !chat.deletedAt && groupView && <ChatNotifyMark chat={chat} />}
          {/* (a phone with the Share icon at the right: that one people icon, not a second one here; a group chat: its
              faces say it) */}
          {shared && !groupView && !(phone && onShare) && <SharedChatMark audience={shared.audience} hidden={!!shared.audienceHidden} {...(phone && openWho ? { onOpen: openWho } : {})} />}
          {/* a chat only I see in a team project: its lock, where a shared one has its people (QA TC-1068) */}
          {!shared && chat && privateInTeamProject(chat, project) && <PrivateChatMark />}
          {sharedBy && !phone && <SharedByLine by={sharedBy} />}
        </div>
        </div>
        {/* the chat's folder on this computer, only while it matters (docs/decisions/20261212-folder-chip-when-needed.md;
            the desktop app's own folder panel opens under it). First of the header's controls: the title gives way when it
            appears, so the buttons after it do not move */}
        {chat && !chat.deletedAt && isDesktop() && <FolderChip compact={phone} />}
        {/* a chat of a team project: the project's chat room, one tap away (docs/decisions/20261120-project-is-room.md D5;
            a phone: its icon, a dot while something is unread) */}
        {chat && !chat.deletedAt && !phoneGroup && <ProjectRoomButton project={project} look={phone ? 'icon' : 'button'} testId="chat-project-room" />}
        {/* who sees it and Share (components/HeaderShare.tsx); a phone: the Share icon only */}
        {chat && !phone && (
          <HeaderShare who={headerWho} onShare={onShare} testId="chat-share" reason={shareReason}
            {...(shareKind === 'room' && !shared ? { label: t('chat.roomShare.button') } : {})}
            extra={latestMine ? <Button size="sm" variant="ghost" onClick={() => setSendingLatest({ id: latestMine.id, content: latestMine.content })} className="shrink-0 pointer-coarse:min-h-11" data-testid="chat-send-latest">{t('chat.shareToRoom')}</Button> : undefined} />
        )}
        {isDesktop() && <BrowserToggle />}
        {chat && phone && !phoneGroup && <HereFaces here={here} testId="chat-header" />}
        {chat && phone && !phoneGroup && <HeaderShare icon onShare={onShare} reason={shareReason} testId="chat-share" {...(shareKind === 'room' && !shared ? { label: t('chat.roomShare.button') } : {})} />}
        {/* the work card where it cannot float (or folded): a popover, a phone's sheet (a phone's group chat: from its ⋯) */}
        {workData && !workFloating && !phoneGroup && <WorkCardButton data={workData} phone={phone} canFloat={workCanFloat} onUnfold={() => setWorkFolded(false)} />}
        {/* one tap to who sees it (its creator's Share is in that dialog) */}
        {/* (a little room after the title and its bell-off mark: the faces' button reaches 4 px out on each side) */}
        {phoneGroup && stack && <span className="ml-1 flex shrink-0"><PeopleStack people={stack} here={hereRings} onOpen={openWho ?? (() => setMembers(true))} testId="chat-header" /></span>}
        {/* (22 px dots, as the admin bars' ⋯: at 18 px a phone's ⋯ beside the faces read as nothing, QA 12-11) */}
        {phoneGroup && (
          <IconButton label={t('common.more')} onClick={() => setMoreAsk((n) => n + 1)} className="size-11 shrink-0" data-testid="chat-more">
            <Ellipsis size={22} aria-hidden />
          </IconButton>
        )}
        {sendingLatest && <ShareToRoom chatId={chatId} messageId={sendingLatest.id} answer={sendingLatest.content} roomId={sideRoomId ?? undefined} onClose={() => setSendingLatest(null)} />}
      </div>
      <div ref={setArea} className="relative flex min-h-0 flex-1 flex-col">
      {workFloating && workData && <WorkCardFloat data={workData} onFold={() => setWorkFolded(true)} />}
      {workAll && workAll.files.length > 0 && <WorkFilesSheet data={workAll} open={filesSheet} onClose={() => setFilesSheet(false)} />}
      <div ref={scroller} onScroll={onScroll} className="scroll-thin min-h-0 flex-1 overflow-y-auto" style={workShift ? { paddingRight: workShift } : undefined} data-testid="messages">
        {/* 20px between turns, 12px from a question to its answer (docs/decisions/20261209-ui-polish-t3-chrome.md) */}
        <div ref={content} className="mx-auto max-w-(--chat-col) space-y-5 px-4 py-8 max-md:py-4 [&>[data-testid=user-message]:has(+[data-testid=assistant-message])]:mb-3">
          {olderBusy && <Loader2 size={16} className="mx-auto animate-spin text-faint" aria-label={t('common.loading')} />}
          {loading && <Skeleton lines={6} />}
          {loadError && !loading ? <LoadError error={loadError} onRetry={load} what="chat" /> : null}
          {/* the chat's pictures (attachments and answers' pictures, this branch): ← → in the image viewer walks through
              these; each says who sent it and when */}
          {/* the message box below answers the AI's open question (not when it is not shown: a trashed or read-only chat) */}
          <BoxAnswers.Provider value={chat?.deletedAt || readOnly ? null : (question?.request.requestId ?? null)}>
          <ChatLinks.Provider value={chatLinks}>
          <ImageGroup>
            {/* a chat made by "Continue in a chat only you see": where it came from, above its first message */}
            {chat?.forkedFrom && messages.length > 0 && allHere && !loading && <ForkedFromLine from={chat.forkedFrom} />}
            {/* a shared chat: the comments on the chat itself, at its top (docs/decisions/20261211-comments-under-answers.md);
                with no answer and no comment yet, one quiet way to leave the first */}
            {groupView && allHere && !loading && (
              chatComments.length > 0
                ? <ChatCommentsCard items={chatComments} onOpen={() => openComments('chat')} meId={me.user.id} mentionedOf={mentionedOf} />
                // (only in an empty chat: once anything was asked, comments go under the answers, never a lone floating link)
                : canComment && messages.length === 0 && (
                  <button type="button" onClick={() => openComments('chat', true)} className="mx-auto flex items-center gap-1.5 rounded-full px-3 py-1 text-xs text-faint hover:bg-hover hover:text-ink" data-testid="chat-comment-first">
                    <MessageCircle size={13} aria-hidden />{t('chat.comments.add')}
                  </button>
                )
            )}
            {/* one stream in every chat: no group-chat branch (docs/decisions/20261211-one-chat-stream.md) */}
            {timeline.map((item, k) => {
              // who changed its people since the row before (a chat shared with people; nothing before the oldest row
              // read while older ones are still to load)
              const at = item.kind === 'message' ? item.m.createdAt : item.p.createdAt
              const prevAt = k ? (timeline[k - 1]!.kind === 'message' ? (timeline[k - 1] as { m: { createdAt: string } }).m.createdAt : (timeline[k - 1] as { p: { createdAt: string } }).p.createdAt) : null
              const lines = audienceEvents.length ? eventsBetween(audienceEvents, prevAt, at).filter(() => k > 0 || allHere) : []
              return (
                <Fragment key={item.kind === 'message' ? item.m.id : item.p.id}>
                  {lines.map((e) => <ChatEventLine key={`${e.at}-${e.kind}-${e.actor}`} e={e} />)}
                  {rowOf(item)}
                </Fragment>
              )
            })}
            {eventsBetween(audienceEvents, (() => { const l = timeline.at(-1); return l ? (l.kind === 'message' ? l.m.createdAt : l.p.createdAt) : null })(), null).filter(() => timeline.length || allHere).map((e) => <ChatEventLine key={`${e.at}-${e.kind}-${e.actor}`} e={e} />)}
          </ImageGroup>
          </ChatLinks.Provider>
          </BoxAnswers.Provider>
          {!chat?.deletedAt && <QueuedMessages chatId={chatId} onFocusComposer={() => composer.current?.focus()} shared={shared && !readOnly ? { audience: shared.audience, kind: shared.kind, othersWaiting: shared.waiting ?? 0, group: groupView, quoteOf: queuedQuote, mentionedOf, meId: me.user.id } : undefined} />}
        </div>
      </div>
      {/* a group chat: "Trina answered ↑" (her answer ended out of sight), "Back to latest" (after a tap on a quote) */}
      {groupView && (answeredChip || (jumped && away)) ? (
        <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2 gap-2" style={chipsAt}>
          {answeredChip && <FloatChip onClick={toAnswered} testId="ai-answered-chip"><AiMark place="menu" />{t('chat.group.answered', { ai: aiName(t) })} <span aria-hidden>↑</span></FloatChip>}
          {jumped && away && !answeredChip && <FloatChip onClick={() => { list.toBottom(); setAway(false); setJumped(false) }} testId="to-latest-chip"><ArrowDown size={14} aria-hidden />{t('chat.group.toLatest')}</FloatChip>}
        </div>
      ) : away && (
        <IconButton label={t('chat.toBottom')} onClick={() => { list.toBottom(); setAway(false) }} className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full border border-line bg-surface shadow-md" style={chipsAt} data-testid="chat-to-bottom">
          <ArrowDown size={16} aria-hidden />
        </IconButton>
      )}
      </div>
      <div style={workShift ? { paddingRight: workShift } : undefined}>
      <div className={clsx('mx-auto w-full max-w-(--chat-col) pb-[var(--box-bottom)]', composerInset)} data-bottom-bar>
        {chat?.deletedAt ? (
          <TrashedBanner chat={chat} onShown={setChat} />
        ) : readOnly ? (
          <SharedReadOnly />
        ) : guestNoAi && !groupView ? (
          // a guest whose AI is off: one line in place of the box (components/GuestView.tsx); in a shared chat the box is
          // a comment box (on the newest answer, else the chat: docs/decisions/20261211-comments-under-answers.md)
          <GuestNoAi className="mb-3" />
        ) : (
          <>
          {/* I answered the AI, and the answer waits for a free place among the team's answers (Chat.waitingForPlace) */}
          {chat?.waitingForPlace && <p className="pb-2 text-sm text-muted" role="status" data-testid="waiting-for-place">{t('chat.waitingForPlace')}</p>}
          {/* an edit or a new answer replaced a part that saved files: they stay as they are (no confirm before it) */}
          {branchNote && <p className="pb-2 text-sm text-muted" role="status" data-testid="branch-files-note">{t('chat.branchNotice')}</p>}
          {/* one suggestion under the newest answer: the welcome invite on the first result, else schedule or PPT */}
          {/* (not for a guest: no team skills, schedules or welcome invite are theirs, and the server refuses it) */}
          {/* an "@name" in my last send of someone who cannot see the chat: told to me alone */}
          {outside.length > 0 && (
            <p className="flex items-start gap-2 pb-2 text-sm text-muted" role="status" data-testid="mention-outside-hint">
              <span className="min-w-0 flex-1">{t('chat.group.notInChat', { names: outside.join(', ') })}</span>
              <button type="button" onClick={() => setOutside([])} aria-label={t('common.close')} className="touch-hit shrink-0 rounded-md px-1 text-faint hover:text-ink">×</button>
            </p>
          )}
          {!guestHere && <ResultSuggestion chatId={chatId} messages={messages} busy={busy} />}
          <Composer
            ref={composer}
            // "no usable AI" above the box, unless the newest answer failed for want of AI: its own line has the button
            // (a guest whose AI is off in a group chat still talks to the people: no "no usable AI" band there)
            aiBand={!noAiError(messages.at(-1)) && !(guestNoAi && groupView)}
            reportBox
            draftId={chatId}
            ensureChat={async () => chatId}
            running={runningMine}
            onSend={onBoxSend}
            sendWhileUploading
            group={groupView ? (guestNoAi
              ? { people: audience, meId: me.user.id, comment: true, everyone, placeholder: t('chat.comments.placeholderLatest') }
              : { people: audience, meId: me.user.id, above: (text, clear) => (canComment && chatterHint(text) ? <ChatterHint onComment={() => commentFromBox(text, clear)} /> : null) }) : undefined}
            answering={question ? { question: question.request.question, onAnswer: ({ text, provenance }) => onAnswer(question.request.requestId, text, provenance) } : undefined}
            choiceWaiting={choosing}
            onStop={() => stopAndSendQueued(chatId)}
            engine={{ engine: chat?.engine, model: chat?.model, effort: chat?.effort ?? null }}
            onEngine={choose && rights.creator ? onEngine : undefined}
            engines={engines}
            models={models}
            placeholder={t('chat.askPlaceholder')}
            footer={t('chat.footerAi')}
            who={who}
            // the earlier answer ended but the end of its work is not confirmed yet (Chat.ending): one plain line, no send
            hold={chat?.ending ? t('chat.endingEarlier') : undefined}
            // someone else's question is being answered: a line saying whose, and what I send now waits for it
            note={sharedLine ? t(sharedLine.key, { name: sharedLine.name }) : undefined}
            later={!!othersTurn || !!shared?.waiting}
            sharedUploads={shared ? { audience: shared.audience, allowed: shared.canUpload !== false, kind: shared.kind, solo: shared.solo === true } : undefined}
            projectId={chat?.projectId ?? null}
            autoFocus
          />
          </>
        )}
        {(chat?.deletedAt || readOnly) && <p className="pt-2 text-center text-micro text-faint max-md:hidden">{shared ? (shared.audienceHidden ? t('chat.footerAi') : t('chat.footerShared', { n: shared.audience })) : t('chat.footerPrivate')}</p>}
      </div>
      </div>
      {members && project && (
        <ProjectMembersDialog
          project={project}
          onClose={() => setMembers(false)}
          // who sees the chat now (its count, and whether anyone else does by a rule)
          onSaved={() => void api.call(API.getChat, { params: { id: chatId } }).then((c) => { setChat(c); upsertChat(c) }, () => {})}
        />
      )}
      {movingProject && chat && (
        <MoveToProjectDialog
          chat={chat}
          onClose={() => setMovingProject(false)}
          onMoved={(c) => {
            setChat(c)
            upsertChat(c)
          }}
        />
      )}
    </FileDropZone>
    {/* the thread in the address (a shared chat's answer): a column beside the chat on a computer, the screen on a phone */}
    {/* the comments of an answer (or of the chat): the thread's place, beside the chat; the screen on a phone */}
    {commentsFor && chat && groupView && !threadRoot && (
      <RoomSideColumn label={t('chat.comments.title')} testId="comments-column" divider="thread">
        <CommentsPanel key={commentsFor} chat={chat} answer={commentsFor === 'chat' ? null : messages.find((m) => m.id === commentsFor) ?? null} meId={me.user.id} people={audience} everyone={everyone} writable={canComment} mentionedOf={mentionedOf} onClose={closeComments} write={commentWrite}
          onBack={allComments && !phone ? () => { setCommentsFor(null); setCommentWrite(false) } : undefined} />
      </RoomSideColumn>
    )}
    {allComments && groupView && !phone && !commentsFor && !threadRoot && (
      <RoomSideColumn label={t('chat.comments.all')} testId="all-comments-column" divider="thread">
        {/* (← back to the work card only where the chat has one) */}
        <AllComments panel chatId={chatId} answers={messages.filter((m) => m.role === 'assistant')} meId={me.user.id} mentionedOf={mentionedOf} onClose={() => setAllComments(false)}
          onBack={workData ? () => setAllComments(false) : undefined} onPick={openCommentsAt} />
      </RoomSideColumn>
    )}
    {allComments && groupView && phone && (
      <AllComments chatId={chatId} answers={messages.filter((m) => m.role === 'assistant')} meId={me.user.id} mentionedOf={mentionedOf} onClose={() => setAllComments(false)}
        onPick={openCommentsAt} />
    )}
    {threadRoot && chat && (
      <RoomSideColumn label={t('rooms.thread')} testId="chat-thread-column" divider="thread">
        <ChatThreadPanel key={threadRoot} chat={chat} rootId={threadRoot} meId={me.user.id} onClose={closeThread} onShownBranch={messages.some((m) => m.id === threadRoot)} />
      </RoomSideColumn>
    )}
    </div>
  )
}

/** "실행 취소", the word of the delete toast's own button for the same thing (docs/decisions/20261126-shared-menus.md:
 * undo is 실행 취소; QA after #651): the chat is back at once (the banner goes, the box comes); a refusal puts it back in
 * the trash with a toast */
function TrashedBanner({ chat, onShown }: { chat: Chat; onShown: (c: Chat) => void }) {
  const t = useT()
  const locale = useLocale()
  const purge = chatPurgeAt(chat.deletedAt!, chatTrashDays(useMeStrict()))
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-warn/40 bg-warn-soft px-4 py-3 text-sm text-warn">
      <Trash2 size={16} className="shrink-0" aria-hidden />
      <span className="flex-1">{t('chat.inTrash', { date: formatDate(purge, locale) })}</span>
      <Button size="sm" onClick={() => void trashChat(chat, false, { onShown })} data-testid="chat-trash-restore">
        <RotateCcw size={14} aria-hidden /> {t('common.undo')}
      </Button>
    </div>
  )
}

/** Desktop app only: open / close the in-app Browser pane the desktop app draws next to this page. */
function BrowserToggle() {
  const t = useT()
  const pane = usePaneState()
  return (
    <IconButton label={pane.driving ? t('browser.driving') : t('browser.title')} onClick={() => desktop()?.pane.toggle()} aria-pressed={pane.open} className={pane.open ? 'bg-hover text-ink' : undefined} data-testid="browser-toggle">
      <span className="relative inline-flex">
        <Globe size={16} />
        {pane.driving && <span className="absolute -top-0.5 -right-0.5 h-2 w-2 animate-pulse rounded-full bg-accent" aria-hidden />}
      </span>
    </IconButton>
  )
}

/** the answer failed because nothing answers this person (the button to connect or ask is on it) */
const noAiError = (m: { role: string; status?: string; error?: Parameters<typeof chatErrorReason>[0] | null } | undefined) =>
  !!m && m.role === 'assistant' && m.status === 'error' && !!m.error && isNoAiReason(chatErrorReason(m.error))

/** "This chat is no longer shared with you" (a chat someone shared with me that I was taken out of) and the way Home.
 * What I had typed in its box is not lost (QA TC-2032): the box's draft is kept per chat (lib/localData.ts), so it shows
 * here with Copy, to paste into a chat of my own. */
function NoLongerShared({ userId, chatId }: { userId: string; chatId: string }) {
  const t = useT()
  const [draft] = useState(() => fromWire(readDraft(userId, chatId)).text.trim())
  return (
    <div className="flex h-full flex-col justify-center" data-testid="chat-not-found" data-gone="shared">
      <EmptyState screen title={t('notifications.event.chat.sharedGone')}>
        {draft && (
          <div className="mx-auto mt-1 mb-3 w-full max-w-md text-left" data-testid="chat-gone-draft">
            <p className="mb-1.5 text-sm break-keep text-muted">{t('chat.goneDraft')}</p>
            <div className="rounded-xl border border-line bg-surface p-3">
              <p className="max-h-40 overflow-y-auto text-sm leading-6 break-words whitespace-pre-wrap text-ink" data-testid="chat-gone-draft-text">{draft}</p>
              <div className="mt-2 flex justify-end">
                <CopyButton text={draft} showLabel />
              </div>
            </div>
          </div>
        )}
        <Link to="/" className="mt-1 inline-block font-medium text-accent-text underline" data-testid="chat-gone-home">
          {t('notFound.home')}
        </Link>
      </EmptyState>
    </div>
  )
}

/** A shared chat link of a team project in the trash, opened by one of its members: the project is in the trash, who
 * moved it there, who can restore it, and its page (where its creator or an admin restores it). The project is read
 * as its card is (GET /api/projects/:id?manage=1: its name and state only); not readable any more: the plain answer. */
function ChatOfTrashedProject({ projectId }: { projectId: string }) {
  const t = useT()
  const [project, setProject] = useState<Project | null | false>(null)
  useEffect(() => {
    let live = true
    api.call(API.getProject, { params: { id: projectId }, query: { manage: '1' } }).then((p) => live && setProject(p.inTrash ? p : false), () => live && setProject(false))
    return () => { live = false }
  }, [projectId])
  const lines = useTrashLines(project || {})
  if (project === null) return <Skeleton lines={3} className="p-6" />
  return (
    <div className="flex h-full flex-col justify-center" data-testid="chat-not-found">
      <EmptyState screen title={project ? t('chat.projectInTrash', { name: project.name }) : t('chat.notFound')}>
        {project ? (
          <>
            {lines.moved && <p className="mb-1 break-keep" data-testid="chat-project-trashed-by">{lines.moved}</p>}
            <p className="mb-1 break-keep" data-testid="chat-project-trash-restores">{project.canRestore ? t('chat.projectInTrashYou') : lines.restores}</p>
            <Link to={`/projects/${project.id}`} className="mt-1 inline-block font-medium text-accent-text underline" data-testid="chat-project-open">
              {t('chat.openProject')}
            </Link>
          </>
        ) : (
          <p className="mb-1 break-keep" data-testid="chat-not-found-why">{t('chat.notFoundWhy')}</p>
        )}
      </EmptyState>
    </div>
  )
}

/** Settles 'updating' once the message sent with `clientMessageId` waits for Trina's update or for the connection to
 * come back (store/chats.ts deliver; it goes by itself then, so the box lets go of the text and a second send cannot
 * make it twice, QA TC-r2d-06); never while it was sent or refused before (`sent` ends the watch). */
function untilWaitingForUpdate(chatId: string, clientMessageId: string, sent: Promise<void>): Promise<'updating'> {
  return new Promise((resolve) => {
    const waits = (s: ReturnType<typeof useChats.getState>) => !!s.threads[chatId]?.messages.some((m) => m.local?.clientMessageId === clientMessageId && (m.local.updating || m.local.offline))
    if (waits(useChats.getState())) { resolve('updating'); return }
    const stop = useChats.subscribe((s) => { if (waits(s)) { stop(); resolve('updating') } })
    void sent.then(stop, stop)
  })
}
