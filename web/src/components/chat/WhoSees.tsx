// The line under a chat's box that says who sees the chat (docs/DECISIONS.md "Who sees it, always"): "나만 봐요", "나와
// 관리자만 봐요" (only a project made before outside projects/, which the owner and admins see by their role) or "멤버 N명이
// 이 채팅을 볼 수 있어요" (lib/sharedChat.ts whoSees; a project in projects/ is its members', docs/DECISIONS.md "Project
// contents only for members"), on every project chat's box and every open chat's but a group chat's
// (components/chat/Composer.tsx `who`; a group chat's header faces and 공유 say who sees it:
// docs/decisions/20261210-group-chat-no-who-sees-line.md). Quiet text with a small icon: a lock while only I see it, people
// otherwise. For a shared chat (or a box whose new chat will be shared) whose members the person may change
// (Project.membersEditable) it is a button that opens the members dialog (components/ProjectMembersDialog.tsx); anything
// else has nothing to open; its tooltip says what it opens. On a phone the button takes taps from a 44 px box without
// making the line taller. The project page's 멤버 line says the same words by the same rule (whoSeesText 'project').
import { Lock, Users } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useT } from '../../i18n'
import { whoSees } from '../../lib/sharedChat'

/** The words of whoSees: "나만 봐요", "나와 관리자만 봐요", or how many in the place's own words: a new chat's box ("새 채팅은
 * 멤버 N명이 …"), an open chat ("멤버 N명이 이 채팅을 …") or the project page's 멤버 line ("N명이 봐요"). */
export function whoSeesText(t: ReturnType<typeof useT>, shared: { audience?: number; alone?: boolean } | null, place: 'new' | 'chat' | 'project'): string {
  const who = whoSees(shared)
  // a new chat's box says it as a sentence of the same shape as the shared one ("새 채팅은 나만 볼 수 있어요." / "새 채팅은
  // 멤버 N명이 볼 수 있어요."), whatever the project's own members: one rule, what the server does for the new chat
  // an open chat only I see: the full sentence, as its header's lock says it (QA TC-1068), not a bare "Only me"
  if (who.kind === 'me') return place === 'new' ? t('projects.newChatMe') : place === 'chat' ? t('chat.privateLabel') : t('chat.whoMe')
  if (who.kind === 'admins') return t('chat.whoMeAdmins')
  return t(place === 'new' ? 'projects.sharedNewChat' : place === 'chat' ? 'chat.sharedSeen' : 'projects.membersCount', { n: who.n })
}

/** A chat made with "Continue in a new chat" that only I see (Chat.forkedFrom): "🔒 나만 보는 채팅 · ‘<제목>’에서 이어
 * 왔어요. 원래 채팅은 그대로예요.", the title a link to the original while I may open it (docs/decisions/20261126-chat-fork-tree.md) */
function ForkWho({ from }: { from: { title: string; chatId?: string } }) {
  const t = useT()
  const mark = '\u0001'
  const [before = '', after = ''] = t('chat.forkWho', { title: mark }).split(mark)
  const title = from.title.trim() || t('chat.untitled')
  return (
    <span data-testid="who-sees" data-who="me" data-fork="">
      <Lock size={12} className="mr-1 inline-block align-[-1px]" aria-hidden />
      {before}
      {from.chatId ? <Link to={`/c/${from.chatId}`} className="underline decoration-dotted underline-offset-2 hover:text-ink hover:decoration-solid" title={t('chat.forkedFromOpen')} data-testid="who-sees-fork-link">{title}</Link> : title}
      {after}
    </span>
  )
}

export function WhoSeesLine({ shared, place, onOpen, text: words, openLabel, forkedFrom }: {
  /** a shared chat's count with its project's `alone`, or the project whose new chat will be shared; null: a chat of
   * one person */
  shared: { audience?: number; alone?: boolean } | null
  /** the box of a chat not made yet ("새 채팅은 …") or an open chat ("… 이 채팅을 …") */
  place: 'new' | 'chat'
  /** opens the members dialog: only for a shared chat whose members the person may change (a chat shared with people
   * and groups: its Share dialog, for its creator) */
  onOpen?: () => void
  /** the words in place of the count (a chat shared with a group, to someone who may not know how many: "Shared with
   * Sam and Sales") */
  text?: string
  /** the button's tooltip ("Manage members" by default; a chat's Share dialog: "Change who sees it") */
  openLabel?: string
  /** a chat only I see made with "Continue in a new chat": says so, with the chat it came from (ForkWho) */
  forkedFrom?: { title: string; chatId?: string }
}) {
  const t = useT()
  if (!shared && forkedFrom && place === 'chat' && !words) return <ForkWho from={forkedFrom} />
  const who = whoSees(shared)
  const text = words ?? whoSeesText(t, shared, place)
  const Icon = who.kind === 'me' && !words ? Lock : Users
  const body = (
    <>
      <Icon size={12} className="mr-1 inline-block align-[-1px]" aria-hidden />
      {text}
    </>
  )
  if (!shared || !onOpen)
    return (
      <span data-testid="who-sees" data-who={who.kind}>
        {body}
      </span>
    )
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-haspopup="dialog"
      title={openLabel ?? t('chat.whoOpens')}
      className="touch-hit rounded-sm underline decoration-dotted underline-offset-2 hover:text-ink hover:decoration-solid"
      data-testid="who-sees"
      data-who={who.kind}
    >
      {body}
    </button>
  )
}
