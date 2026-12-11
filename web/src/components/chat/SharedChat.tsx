// The mark of a shared project chat (docs/DECISIONS.md "Shared project chats"): one people icon, the same in the
// Trina list's row, the project page's row and the chat header (there with how many see it as its tooltip). In every
// chat list a shared chat someone else wrote in shows their faces at its end, after the icon (ChatFaces, their stack:
// FaceStack.tsx; docs/DECISIONS.md "Faces in every chat list").
import clsx from 'clsx'
import { Lock, ShieldAlert, Users } from 'lucide-react'
import type { RefObject } from 'react'
import type { Chat, UserRef } from '@mycel/shared/api'
import { useT } from '../../i18n'
import { reactionWho } from '../../lib/rooms'
import { useFaceOf, useNameOf, usePeople, usePeopleList } from '../../store/people'
import { useMe } from '../../store/session'
import { Avatar } from '../Avatar'
import { FaceStack } from '../FaceStack'
import { Tooltip } from '../Tooltip'

/** The icon in a list row: named "공유 채팅" for a screen reader, so the row's link says it. */
/** A chat in a team project that only its creator sees ("Only me", or one from before or brought in): a quiet lock in
 * its rows (docs/DECISIONS.md "Team project chats shared by default"). */
export function PrivateIcon({ className }: { className?: string }) {
  const t = useT()
  return <Lock size={12} role="img" aria-label={t('chat.privateLabel')} className={clsx('shrink-0 text-faint', className)} data-testid="private-icon" />
}

export function SharedIcon({ className }: { className?: string }) {
  const t = useT()
  return <Users size={14} role="img" aria-label={t('chat.sharedLabel')} className={clsx('shrink-0', className)} data-testid="shared-icon" />
}

/** The chat header's mark: the icon, with how many people see the chat as its tooltip. `onOpen`: a phone, where a group
 * chat has no who-sees line under its box (docs/decisions/20261210-group-chat-no-who-sees-line.md) and the header has no
 * Share for this person, in a chat shared with people and groups: the mark opens its Share dialog (who sees it and
 * 나가기), a 44 px button. Anywhere else it stays a plain mark. */
export function SharedChatMark({ audience, hidden = false, onOpen }: { audience: number; hidden?: boolean; onOpen?: () => void }) {
  const t = useT()
  // (a chat shared with a group, to someone who is not told how many: "Shared chat")
  const label = hidden ? t('chat.sharedLabel') : t('chat.shared', { n: audience })
  if (onOpen)
    return (
      <Tooltip label={label}>
        <button type="button" aria-label={label} onClick={onOpen} className="inline-flex size-11 shrink-0 items-center justify-center rounded-md text-muted hover:bg-hover hover:text-ink" data-testid="chat-shared">
          <Users size={15} aria-hidden />
        </button>
      </Tooltip>
    )
  return (
    <Tooltip label={label}>
      <span role="img" aria-label={label} className="inline-flex shrink-0 items-center rounded-md p-1 text-muted" data-testid="chat-shared">
        <Users size={15} aria-hidden />
      </span>
    </Tooltip>
  )
}

/** Who shared a chat shared with people and groups with me, for its header: its creator (only they share it, so they
 * added everyone in it: server/src/chat/people-share.ts chat_share_creator_only). Null for its creator, for a shared
 * project chat (its header keeps "Project / Title") and for a chat of one person. */
export const sharedByOf = (chat: Partial<Pick<Chat, 'shared'>> | null | undefined, me: string): UserRef | null =>
  chat?.shared?.kind === 'people' && chat.shared.by.id !== me ? chat.shared.by : null

/** The chat header's "Shared by {name}" with their face: after the title on a computer, a second muted line under it on
 * a phone (`line`: 4px under the compact title, in a 56px bar; taps pass through to the title's 44px tap box). */
export function SharedByLine({ by, line = false }: { by: UserRef; line?: boolean }) {
  const t = useT()
  const face = useFaceOf()(by)
  const name = useNameOf()(by) ?? by.name
  const words = t('chat.sharedBy', { name })
  return (
    <span title={words} className={clsx('flex min-w-0 items-center gap-1.5 text-muted', line ? 'pointer-events-none mt-1 max-w-full justify-center px-1.5 text-xs' : 'shrink-[3] pl-1 text-sm')} data-testid="chat-shared-by">
      <Avatar user={{ ...face, name }} size={line ? 14 : 18} />
      <span className="truncate">{words}</span>
    </span>
  )
}

/** The chat header's mark of a chat only I see in a team project: the lock, as the shared one's people icon, with
 * "Only you see this chat" as its tooltip and name (QA TC-1068). */
export function PrivateChatMark() {
  const t = useT()
  const label = t('chat.privateLabel')
  return (
    <Tooltip label={label}>
      <span role="img" aria-label={label} className="inline-flex shrink-0 items-center rounded-md p-1 text-muted" data-testid="chat-private">
        <Lock size={15} aria-hidden />
      </span>
    </Tooltip>
  )
}

/** In place of the message box while safe operations (1A) are on: a shared chat can only be read then. */
export function SharedReadOnly() {
  const t = useT()
  return (
    <p role="status" className="flex items-start gap-2 rounded-2xl border border-line bg-subtle px-4 py-3 text-sm leading-6 break-keep text-muted" data-testid="shared-safe-ops">
      <ShieldAlert size={16} className="mt-1 shrink-0" aria-hidden />
      <span className="min-w-0">{t('chat.sharedSafeOps')}</span>
    </p>
  )
}

/** The other people who wrote in a shared chat, as its list gave them (Chat.shared.people: never me); null when nobody
 * else wrote, or the chat came without them (not from a list): its row shows the people icon then. */
export const otherWriters = (shared: Chat['shared']) => (shared?.people?.length ? shared.people : null)

/**
 * Who else wrote in a shared chat, on its list row (Chat.shared.people, the most recent first, never me;
 * docs/DECISIONS.md "Faces in every chat list"): their pictures overlapping (FaceStack, 20 px), at most 3 and then
 * "+N"; on a phone at most 2, so the title keeps its room. Each is the people directory's photo, else the letter.
 * Nothing when nobody else wrote (otherWriters: the row keeps its people icon). The pictures are decorative: the row's
 * link reads "Shared chat · Sam, Jun and 2 more" (an sr-only line), and on a computer the tooltip lists the names on
 * the faces, also while the row (`focusFrom`) has keyboard focus. No name on screen, except on a project page's row
 * (`page`) with one other writer: that face and the name on a computer. `on`: the colour behind the row (a list panel's
 * `subtle`, a page's `canvas`); `selected`: the row is the one on screen. `testId`: the stack's prefix. `where`: the
 * project the row's tag would have named (the faces take its place in the Trina list): after the names, in the tooltip
 * and the label.
 */
export function ChatFaces({ shared, focusFrom, page = false, on = 'canvas', selected, testId = 'project-chat', where }: { shared: NonNullable<Chat['shared']>; focusFrom?: RefObject<HTMLElement | null>; page?: boolean; on?: 'canvas' | 'subtle' | 'surface'; selected?: boolean; testId?: string; where?: string }) {
  const t = useT()
  const me = useMe()
  usePeopleList()
  const byId = usePeople((s) => s.byId)
  const wrote = otherWriters(shared)
  if (!wrote) return null
  const count = Math.max(shared.peopleCount ?? 0, wrote.length)
  // the name and photo as they are now (a rename shows at once, as in rooms); my photo from /api/me while the
  // directory has none for me (not read yet, or it failed)
  const people = wrote.map((p) => ({
    id: p.id,
    name: byId[p.id]?.name ?? p.name,
    avatarVersion: byId[p.id]?.avatarVersion ?? (p.id === me?.user.id ? me.user.avatarVersion : undefined),
  }))
  const writers = reactionWho({ count, users: people }, { sep: t('rooms.nameSep'), more: (list, n) => t('rooms.groupNamesMore', { names: list, n }) })
  // who started it first, then who wrote (QA TC-r2a-10: the names alone read as its owner, and they follow the last
  // writer); the writers left out when the only one is the one who started it
  const by = shared.by
  const started = !by ? null : by.id === me?.user.id ? t('chat.share.startedByMe') : t('chat.share.startedBy', { name: byId[by.id]?.name ?? by.name })
  const onlyStarter = !!by && count === 1 && people[0]!.id === by.id
  const names = (started ? (onlyStarter ? started : `${started} · ${t('chat.share.wroteHere', { names: writers })}`) : writers) + (where ? ` · ${where}` : '')
  const label = <span className="sr-only" data-testid={`${testId}-people-label`}>{t('chat.share.facesLabel', { names })}</span>
  if (page && count === 1) {
    const one = people[0]!
    return (
      <span className="flex min-w-0 items-center gap-1.5">
        <Avatar user={one} size={20} />
        {/* a phone keeps the face only, so the title has the room (a name cut to "O." said nothing; QA TC-1081); the
            screen reader reads the label */}
        <span aria-hidden className="truncate max-md:hidden" data-testid={`${testId}-by`}>{one.name}</span>
        {label}
      </span>
    )
  }
  return (
    <>
      <Tooltip label={names} focusFrom={focusFrom}>
        <FaceStack people={people} count={count} hoverRing on={on} selected={selected} testId={testId} />
      </Tooltip>
      {label}
    </>
  )
}
