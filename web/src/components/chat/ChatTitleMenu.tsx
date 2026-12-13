// The chat's title in the chat header, as a menu (main's TitleMenu): Rename, "Move to project" ("Change project"
// whenever the chat is in a project, also one the person can no longer see), Delete. The move item is here so that it works on a phone too, where the header has no room for
// more buttons. "링크 복사" (the chat's address, for whoever may open it) is there for every chat that has been made, so
// the title is a menu even when the person may change nothing; a chat shared with people has it in the who-sees dialog its
// header's faces open instead (Chat.tsx `linkInShare`). No "상단에 고정" here: pinning is the chat list's ··· and long
// press (chat/chatMenuItems.tsx), and no "볼 수 있는 사람": the header's faces open it (docs/decisions/20261212-ux-cuts-chat.md).
// Where a phone's group chat shows no faces (a server where every chat is confidential reads none), its ⋯ keeps
// "볼 수 있는 사람" and "링크 복사" so both still have a way in.
// A shared project chat (docs/DECISIONS.md "Shared project chats") offers only what the person may do: rename for its
// creator, delete for its creator or a project editor, never a move (it stays in its project) and never a share (it is
// shared). With nothing to offer the title is a plain heading. A shared chat also offers "Continue in a chat only you
// see" (docs/decisions/20261126-chat-fork.md): a new chat only I see in the same project with this conversation so far,
// where my memories and apps work (the AI points here when asked for one in a shared chat); my own chat "Fork", and a
// fork under a chat "Detach to top level" (docs/decisions/20261126-chat-fork-tree.md, components/chat/forkItems.tsx).
// No "Share" here any more: it is the button at the top right of the chat's header (docs/DECISIONS.md "Share in the title
// row"; pages/Chat.tsx, components/HeaderShare.tsx), one place for it. A chat someone shared with me offers "Hide from my list" (its creator never hides it) and "Leave this chat", and "Continue in a chat
// only you see" makes the copy outside projects.
// "Open in the app" (QA TC-2266; lib/team-link.ts pageOpenInAppHref) opens this chat in the desktop app, in a computer's
// web browser on macOS or Windows only (not at phone width, not inside the apps); a room's and a project's menus have it too.
// The items and their order are the one list's (components/menus/entityMenu.tsx; docs/decisions/20261126-shared-menus.md).
import { PRODUCT } from '@mycel/shared'
import type { Chat } from '@mycel/shared/api'
import { useT } from '../../i18n'
import { useMe } from '../../store/session'
import { mayHideChat, mayLeaveChat } from '../../lib/sharedChat'
import { clientKind } from '../../lib/desktop'
import { platform } from '../../lib/pwa'
import { pageOpenInAppHref } from '../../lib/team-link'
import { useMediaQuery } from '../ui'
import { TitleMenu } from '../TitleMenu'
import { menuItem, orderMenu } from '../menus/entityMenu'
import { useCopyChatLink } from './copyChatLink'
import { moveLabel } from './ChatProject'
import { useForkItems } from './forkItems'

type MenuChat = Pick<Chat, 'projectId'> & Partial<Pick<Chat, 'id' | 'title' | 'shared' | 'confidential' | 'deletedAt' | 'sideRoomId' | 'schedule' | 'muted' | 'notifyLevel' | 'forkParents'>>

export function ChatTitleMenu({ chat, title, more, linkInShare = false, onComments, commentsCount, files, onNotify, onMute, onRename, onMove, onDelete, onFork, onDetach, onHide, onLeave, onRoom, whoSees, project }: { chat: MenuChat; title: string
  /** a phone: the chat's project (the header has no crumb there, QA 12-11: "QA Wa…" left the title no room) */
  project?: { name: string; onOpen: () => void }
  /** a phone's group chat: the header's ⋯ opens this menu, the title is plain words (components/TitleMenu.tsx `more`) */
  more?: { request: number; back: () => void }
  /** that ⋯'s "대화 열기": its project's chat room (who sees the chat: the header's faces) */
  onRoom?: () => void
  /** "볼 수 있는 사람 · N명" (the who-sees dialog, or a project's members): only where the header shows no faces to open
   * it (a server where every chat is confidential reads no faces), so there is always a way to it */
  whoSees?: { label: string; onOpen: () => void }
  /** that ⋯ (no work card on a phone): "이 채팅의 댓글 (N)" ("이 채팅의 댓글" with none, never "(0)"), and "이 채팅의 파일 (N)"
   * when the chat has files (none: no entry). Another chat on a phone has the header's work card button instead */
  commentsCount?: number; files?: { n: number; onOpen: () => void }
  /** the header's faces open the chat's who-sees dialog, which has "Copy link": no second "Copy link" here */
  linkInShare?: boolean; /** a shared chat's "이 채팅의 댓글" (docs/decisions/20261211-comments-under-answers.md) */ onComments?: () => void; onNotify?: () => void; onMute?: () => void; onRename?: () => void; onMove?: () => void; onDelete?: () => void; onFork?: () => void; onDetach?: () => void; onHide?: () => void; onLeave?: () => void }) {
  const t = useT()
  const me = useMe()
  const forkItems = useForkItems(chat, { testId: 'chat', onFork, onDetach })
  const copyLink = useCopyChatLink()
  const phone = useMediaQuery('(max-width: 767.98px)')
  // "Open in the app": my own chats only; a shared chat's menu is kept short (docs/decisions/
  // 20261210-group-chat-polish.md); its project's menu and a room's still have it
  const appHref = chat.id && !chat.deletedAt && !chat.shared ? pageOpenInAppHref({ scheme: PRODUCT.linkScheme, origin: typeof location === 'undefined' ? '' : location.origin, path: `/c/${chat.id}`, platform: platform(), client: clientKind(), phone }) : null
  // the one list's order (components/menus/entityMenu.tsx), as the row's "···"
  const items = orderMenu([
    ...(chat.id && onComments ? [menuItem(t, 'comments', { onSelect: onComments, testId: 'chat-comments-all', ...(commentsCount ? { label: t('chat.comments.allCount', { n: commentsCount }) } : {}) })] : []),
    ...(chat.id && files ? [menuItem(t, 'files', { label: t('chat.workCard.filesCount', { n: files.n }), onSelect: files.onOpen, testId: 'chat-files-all' })] : []),
    // a shared chat is a group chat: "Notifications" opens my level for it, all, mentions or off (docs/decisions/
    // 20261210-shared-chat-group-chat.md; GroupChat.tsx ChatNotifyMenu), in place of Mute; also a project's chat
    // (only where it is a group chat: shared with someone else, not a room's side chat: Chat.tsx groupView)
    ...(chat.id && chat.shared && !chat.deletedAt && onNotify ? [menuItem(t, 'notify', { onSelect: onNotify, testId: 'chat-notify' })] : []),
    // a room's side chat shared with people keeps its old "Mute this chat" / "Unmute this chat" (chat/message-notices.ts)
    ...(chat.id && chat.shared && !chat.projectId && !chat.deletedAt && !onNotify && onMute ? [menuItem(t, chat.muted ? 'unmute' : 'mute', { onSelect: onMute, testId: chat.muted ? 'chat-unmute' : 'chat-mute' })] : []),
    ...(chat.id && !linkInShare ? [menuItem(t, 'copyLink', { onSelect: () => void copyLink({ id: chat.id!, shared: chat.shared, projectId: chat.projectId, confidential: chat.confidential, deletedAt: chat.deletedAt, sideRoomId: chat.sideRoomId }), testId: 'chat-copy-link' })] : []),
    ...(appHref ? [menuItem(t, 'openInApp', { onSelect: () => { location.href = appHref }, testId: 'chat-open-in-app' })] : []),
    ...(onRename ? [menuItem(t, 'rename', { onSelect: onRename, testId: 'chat-rename' })] : []),
    ...(whoSees ? [menuItem(t, 'members', { label: whoSees.label, onSelect: whoSees.onOpen, testId: 'chat-who-sees-item' })] : []),
    ...(onRoom ? [menuItem(t, 'openRoom', { onSelect: onRoom, testId: 'chat-room-item' })] : []),
    ...(project ? [menuItem(t, 'openProject', { label: t('chat.project.open', { name: project.name }), onSelect: project.onOpen, testId: 'chat-open-project' })] : []),
    ...(onMove ? [menuItem(t, 'move', { label: t(moveLabel(chat)), onSelect: onMove, testId: 'chat-project-move' })] : []),
    // Fork (my own chat) or "Continue in a chat only you see" (a shared one), and Detach to top level for a fork under a
    // chat (components/chat/forkItems.tsx: only where the server forks it; a guest only in their own project's chat
    // while they have AI)
    ...forkItems,
    // one of "Hide from my list" and "Leave" (docs/decisions/20261210-group-chat-polish.md): Hide, which everyone it
    // reached may do; Leave is in the who-sees dialog (the line under the box: ChatShareDialog's footer), and here only
    // where Hide is not offered
    ...(onHide && me && mayHideChat(chat, me.user.id) ? [menuItem(t, 'hide', { onSelect: onHide, testId: 'chat-hide' })] : []),
    ...(onLeave && me && mayLeaveChat(chat, me.user.id) && !(onHide && mayHideChat(chat, me.user.id)) ? [menuItem(t, 'leave', { label: t('chat.leave'), onSelect: onLeave, testId: 'chat-leave' })] : []),
    ...(onDelete ? [menuItem(t, 'delete', { onSelect: onDelete, testId: 'chat-delete' })] : []),
  ])
  if (!items.length)
    return (
      <h1 className="min-w-0 truncate px-1.5 font-medium text-ink" title={title} data-testid="chat-title">
        {title}
      </h1>
    )
  return <TitleMenu name={title} heading="chat-title" testId="chat-menu" items={items} {...(more ? { more } : {})} />
}
