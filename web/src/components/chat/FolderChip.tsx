// The chat's folder on this computer, one quiet chip in the chat's header (desktop app only;
// docs/decisions/20261206-terminal-pane-removed.md, 20261206-chat-folder-first.md and 20261209-folder-chip-icon.md). With
// no folder linked it is one icon ("Link a folder on this computer" in its tooltip); linked, the icon and the folder's
// name (never its path), a dot when something needs the person (the folder is gone, sync stopped for a reason, a first-link question
// waits, a run waits for input) and how many programs the AI left running. A press opens (or closes) the desktop app's
// own folder panel, docked on the right of the page (docs/decisions/20261208-folder-side-panel.md): change or unlink the
// folder, its sync, GitHub mode, Git, Stop. The chip shows it pressed while the panel is open. Nothing when the chat has no folder, nothing
// to link one to and nothing running.
import { FolderSymlink } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { DesktopFolderChip } from '@mycel/shared'
import { desktop } from '../../lib/desktop'
import { useT } from '../../i18n'
import { Tooltip } from '../Tooltip'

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
  if (!bridge || !chip || (!chip.name && !chip.canLink && !chip.running)) return null
  const tip = [chip.name ? t('chat.folder.tip', { name: chip.name }) : chip.canLink ? t('chat.folder.link') : t('chat.folder.tipNone'), chip.running ? t('chat.folder.runningCount', { n: chip.running }) : '', chip.dot ? t('chat.folder.attention') : ''].filter(Boolean).join(' · ')
  const open = () => {
    const r = ref.current?.getBoundingClientRect()
    if (r) bridge.openFolder({ x: r.left, y: r.top, width: r.width, height: r.height })
  }
  return (
    <Tooltip label={tip}>
      <button ref={ref} type="button" onClick={open} aria-label={tip} aria-expanded={chip.open === true}
        data-open={chip.open ? 'true' : undefined}
        className={`relative inline-flex max-w-44 shrink-0 items-center gap-1.5 rounded-md text-xs text-muted ${chip.name && !compact ? 'px-2 py-1' : 'justify-center p-1.5 pointer-coarse:min-w-11'} hover:bg-hover hover:text-ink data-[open=true]:bg-hover data-[open=true]:text-ink pointer-coarse:min-h-11`}
        data-testid="chat-folder-chip">
        <FolderSymlink size={chip.name && !compact ? 14 : 16} aria-hidden className="shrink-0" />
        {chip.name && !compact && <span className="truncate" data-testid="chat-folder-name">{chip.name}</span>}
        {chip.running > 0 && <span className="rounded-full bg-hover px-1.5 text-micro tabular-nums text-ink" data-testid="chat-folder-running">{chip.running}</span>}
        {chip.dot && <span className="absolute top-0.5 right-0.5 h-1.5 w-1.5 rounded-full bg-accent" aria-hidden data-testid="chat-folder-dot" />}
      </button>
    </Tooltip>
  )
}
