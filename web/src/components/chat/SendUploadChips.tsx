// The files of a message sent while they were still uploading (lib/sendUploads.ts; docs/decisions/
// 20261210-send-while-uploading.md), on the message until it is posted: a picture as its square with the percent, any
// other file as a compact chip with its upload's progress; a failed one with its reason. ✕ takes a file out of the
// message (its upload stops). The message's own line under it says it goes once they are up, or offers Retry and "Send
// without the file" (components/chat/Messages.tsx, GroupChat.tsx). A screen reader hears the start and the end of each
// upload (one fixed line in a live region), never its changing percent (shown with aria-live off).
import clsx from 'clsx'
import { FileText, Loader2 } from 'lucide-react'
import { useSendUploads } from '../../lib/sendUploads'
import { formatSize } from '../../lib/format'
import { uploadLabel, uploadPercent } from '../../lib/upload'
import { useLocale, useT } from '../../i18n'
import { ChipRemove, FAILED_REASON, isLocalImage, PictureTile } from '../ChipThumb'

export function SendUploadChips({ ids, onRemove, align = 'end' }: { ids: readonly string[]; onRemove: (id: string) => void; align?: 'start' | 'end' }) {
  const t = useT()
  const locale = useLocale()
  const items = useSendUploads((s) => s.items)
  const list = ids.map((id) => items[id]).filter((u) => !!u)
  if (!list.length) return null
  return (
    <ul className={clsx('flex max-w-[85%] flex-wrap items-center gap-2', align === 'end' ? 'justify-end' : 'justify-start')} aria-label={t('composer.attachments')} data-testid="send-uploads">
      {list.map((u) => {
        const failed = u.status === 'failed'
        const busy = u.status === 'uploading'
        const removeLabel = t('composer.removeAttachment', { name: u.name })
        if (u.file && isLocalImage(u.file))
          return (
            <li key={u.id} className="flex max-w-full items-center gap-2 pt-1.5 pr-1.5 text-xs" data-testid="send-upload-chip" data-status={u.status}>
              <PictureTile name={u.name} file={u.file} busy={busy} percent={busy ? uploadPercent(u.progress) : null} failed={failed} removeLabel={removeLabel} onRemove={() => onRemove(u.id)} />
              <span className="sr-only" role="status">{busy ? t('composer.attaching', { name: u.name }) : u.status === 'done' ? t('composer.attached', { name: u.name }) : ''}</span>
              <span className={failed ? FAILED_REASON : 'sr-only'} role="alert">{failed && <><span className="sr-only">{u.name}: </span>{u.error}</>}</span>
            </li>
          )
        return (
          <li
            key={u.id}
            className={clsx('inline-flex max-w-full items-center gap-2 rounded-xl border py-1.5 pr-2 pl-2.5 text-xs', failed ? 'border-danger/40 bg-danger-soft max-md:w-full' : 'border-line bg-subtle')}
            data-testid="send-upload-chip"
            data-status={u.status}
          >
            <FileText size={15} className="shrink-0 text-muted" aria-hidden />
            <span className="max-w-[180px] truncate font-medium">{u.name}</span>
            <span className="flex min-w-0 items-center">
              {/* start and end, once each */}
              <span className="sr-only" role="status">{busy ? t('composer.attaching', { name: u.name }) : u.status === 'done' ? t('composer.attached', { name: u.name }) : ''}</span>
              {/* the changing percent: seen, not read out */}
              <span className="flex items-center gap-1 text-faint tabular-nums" aria-live="off" aria-hidden data-testid="send-upload-progress">
                {busy && (
                  <>
                    <Loader2 size={12} className="animate-spin" />
                    {uploadLabel(u.progress, t)}
                  </>
                )}
                {u.status === 'done' && formatSize(u.size, locale)}
              </span>
              <span className={FAILED_REASON} role="alert">{failed && <><span className="sr-only">{u.name}: </span>{u.error}</>}</span>
            </span>
            <ChipRemove label={removeLabel} onClick={() => onRemove(u.id)} />
          </li>
        )
      })}
    </ul>
  )
}
