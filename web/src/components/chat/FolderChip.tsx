// The chat's folder on this computer, one quiet chip in the chat's header (desktop app only;
// docs/decisions/20261206-terminal-pane-removed.md, 20261209-folder-chip-icon.md, 20261212-folder-chip-when-needed.md and
// 20261215-chat-any-folder.md). With no folder linked (and one can be linked) it is "Link folder": the only way in from
// the chat, since a chat with no folder runs in the home folder and nothing asks for one. With a folder it shows only
// when it matters: a program the AI started is running (its count), something needs the person (a dot: the folder is
// gone, sync stopped for a reason, a first-link question waits, a run waits for input), or the chat is in GitHub mode;
// Change and Unlink are also in the app menu's View › "Folder and Running Programs…". The icon and the folder's name
// (never its path); a press opens the desktop app's own folder panel under it: link, change or unlink the folder, its
// sync, GitHub mode, Stop. The web page in a browser (no desktop app) shows nothing.
import clsx from 'clsx'
import { FolderSymlink } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { DesktopFolderChip } from '@mycel/shared'
import { desktop } from '../../lib/desktop'
import { useT } from '../../i18n'
import { Tooltip } from '../Tooltip'
import { composerControl } from './composerBox'

export function FolderChip({ compact }: { compact?: boolean }) {
  const t = useT()
  const bridge = desktop()?.terminalChat
  const [chip, setChip] = useState<DesktopFolderChip | null>(null)
  const ref = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!bridge) return
    let live = true
    void bridge.chip().then((c) => live && setChip(c), () => {})
    const off = bridge.onChip((c) => setChip(c))
    return () => { live = false; off() }
  }, [bridge])
  // nothing linked, nothing running, nothing waiting: the quiet "Link folder" entry
  const link = !!chip && !chip.name && chip.canLink && !chip.running && !chip.dot
  if (!bridge || !chip || !(link || chip.running > 0 || chip.dot || chip.github)) return null
  const tip = [chip.name ? t('chat.folder.tip', { name: chip.name }) : t('chat.folder.tipNone'), chip.running ? t('chat.folder.runningCount', { n: chip.running }) : '', chip.dot ? t('chat.folder.attention') : ''].filter(Boolean).join(' · ')
  const open = () => {
    const r = ref.current?.getBoundingClientRect()
    if (r) bridge.openFolder({ x: r.left, y: r.top, width: r.width, height: r.height })
  }
  const named = !!chip.name && !compact
  const label = link && !compact ? t('chat.folder.link') : null
  return (
    <Tooltip label={tip}>
      {/* a quiet context chip (docs/decisions/20261211-ui-polish-composer.md): no edge or fill at rest, the hover fill and
          the ink on hover and while its panel is asked for; 32px with an 8px corner like the message box's controls and
          the header's buttons; a long name is cut with "…" (the tooltip has it in full). Never the folder's path: the
          desktop app gives the page only its name (20261206-chat-folder-first.md). */}
      <button ref={ref} type="button" onClick={open} aria-label={link ? `${t('chat.folder.link')} · ${tip}` : tip} aria-haspopup="dialog"
        className={clsx('relative inline-flex shrink-0 items-center text-xs text-muted transition-colors duration-150 hover:bg-hover hover:text-ink pointer-coarse:min-h-11', composerControl,
          named || label ? 'max-w-52 min-w-0 gap-1.5 px-2.5' : 'w-8 justify-center pointer-coarse:min-w-11')}
        data-testid="chat-folder-chip">
        <FolderSymlink size={named || label ? 14 : 16} aria-hidden className="shrink-0" />
        {named && <span className="min-w-0 truncate" data-testid="chat-folder-name">{chip.name}</span>}
        {label && <span className="min-w-0 truncate" data-testid="chat-folder-link">{label}</span>}
        {chip.running > 0 && <span className="shrink-0 rounded-full bg-hover px-1.5 text-micro tabular-nums text-ink" data-testid="chat-folder-running">{chip.running}</span>}
        {chip.dot && <span className="absolute top-1 right-1 size-1.5 rounded-full bg-accent" aria-hidden data-testid="chat-folder-dot" />}
      </button>
    </Tooltip>
  )
}
