// Share at the top right of a page's title row, as Drive, Notion and Claude have it (docs/DECISIONS.md "Share in the
// title row"): who can see it next to it ("Only me", a count, or the faces of who is in it), then Share. One component
// for a project's page (pages/Projects.tsx ProjectShareRow) and a chat's header (pages/Chat.tsx), so both look and
// behave the same. Share shows only for someone who may share (`onShare`); anyone else sees who can see it and no
// button (a Share that cannot share is a dead end). `icon`: a phone's top bar, which has room for one icon only: the
// people-plus icon named "Share", no words beside it (the line under the box says who sees a chat).
// Never hidden without a reason (docs/decisions/20261202-side-chat-share-room.md): where my own chat can't be shared,
// `reason` says why in Share's place (a phone: the icon stays and says it in a toast); `extra`: another action of the
// row beside Share (a side chat's "Send to a conversation").
import { Lock, UserPlus } from 'lucide-react'
import type { ReactNode } from 'react'
import { useT } from '../i18n'
import { toast } from '../store/ui'
import { Button, IconButton } from './ui'

/** Who can see it, in words: a button when it opens the list of people (`onOpen`), else plain muted words. */
export function WhoSeesWords({ words, onOpen, testId }: { words: string; onOpen?: () => void; testId: string }) {
  if (!onOpen) return <span className="truncate text-sm text-muted" data-testid={testId}>{words}</span>
  return (
    <button type="button" onClick={onOpen} className="touch-hit -mx-1.5 truncate rounded-md px-1.5 py-1 text-sm text-muted hover:bg-hover hover:text-ink" data-testid={testId}>
      {words}
    </button>
  )
}

export function HeaderShare({ who, onShare, icon = false, testId, label, reason, extra }: { who?: ReactNode; onShare?: () => void; icon?: boolean; testId: string
  /** the button's words when not "Share" (a side chat: "Share with the room") */
  label?: string
  /** why it can't be shared, in Share's place (no `onShare`) */
  reason?: string | null
  extra?: ReactNode }) {
  const t = useT()
  const words = label ?? t('projects.share')
  if (icon) {
    if (onShare)
      return (
        <IconButton label={words} onClick={onShare} className="size-11 shrink-0" data-testid={testId}>
          <UserPlus size={18} aria-hidden />
        </IconButton>
      )
    // the reason, on a tap: the icon is where people look for Share
    return reason ? (
      <IconButton label={reason} onClick={() => toast({ level: 'info', text: reason })} className="size-11 shrink-0 text-faint" data-testid={`${testId}-blocked`}>
        <UserPlus size={18} aria-hidden />
      </IconButton>
    ) : null
  }
  if (!who && !onShare && !reason && !extra) return null
  return (
    <div className="flex min-w-0 items-center gap-3 max-md:justify-between" data-testid={`${testId}-cluster`}>
      {who}
      {!onShare && reason && (
        <span className="inline-flex min-w-0 items-center gap-1.5 text-sm text-muted" data-testid={`${testId}-reason`}>
          <Lock size={13} className="shrink-0" aria-hidden />
          <span className="truncate">{reason}</span>
        </span>
      )}
      {extra}
      {onShare && (
        <Button size="sm" onClick={onShare} className="shrink-0 pointer-coarse:min-h-11" data-testid={testId}>
          <UserPlus size={14} aria-hidden /> {words}
        </Button>
      )}
    </div>
  )
}
