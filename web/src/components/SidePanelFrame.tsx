// The box of the right-hand panel (file preview, artifact, Browser pane) and the divider between it and the chat
// (components/PanelDivider.tsx: drag or the arrow keys to resize, double-click to reset; the chat keeps 360 px, a room
// with its thread open 420 + 320 px). On computers it floats beside the page (components/floatPanel.ts: inset, 20px
// corners, the popup shadow, a slide-in; docs/decisions/20261211-right-panel-floating.md), by default 42 % of the row,
// at most 640 px. Phones (< 768 px) get the full-screen sheet and no divider.
// "크게 보기" (PanelExpandButton, in the file and artifact panels' headers): the box takes the whole area beside the
// rail and its list panel (components/Layout.tsx hides the page) and the divider goes; side by side again, the divider comes back and
// sets the width it remembers.
// The keyboard: opened by a click or a key, focus goes into the panel (its first control); closed, it goes back to what
// had it. Opened by itself while the person types (an artifact the AI writes), it leaves the focus where it is. Esc
// closes it (components/Layout.tsx).
import { useLayoutEffect, useRef, type ReactNode } from 'react'
import clsx from 'clsx'
import { Maximize2, Minimize2 } from 'lucide-react'
import { useT } from '../i18n'
import { SIDE_PANEL, SIDE_PANEL_BESIDE_THREAD } from '../lib/panelWidth'
import { setPanelExpanded, usePanelExpanded } from '../lib/sidePanel'
import { PanelDivider } from './PanelDivider'
import { IconButton } from './ui'
import { FLOAT_PANEL, FLOAT_PANEL_CLIP, mayTakeFocus } from './floatPanel'

/** `besideThread`: the page beside the panel is a room with its thread open (pages/Room.tsx). `expanded`: big. */
export default function SidePanelFrame({ children, besideThread = false, expanded = false }: { children: ReactNode; besideThread?: boolean; expanded?: boolean }) {
  const t = useT()
  const box = useRef<HTMLDivElement>(null)
  // focus in on open, back on close (see the top)
  useLayoutEffect(() => {
    const el = box.current
    const before = document.activeElement
    if (!el || !mayTakeFocus(before) || el.contains(before)) return
    const first = el.querySelector<HTMLElement>('header button:not([disabled]), header a[href], button:not([disabled]), a[href], [tabindex="0"]')
    ;(first ?? el).focus({ preventScroll: true })
    return () => {
      const now = document.activeElement
      if (before instanceof HTMLElement && before.isConnected && (!now || now === document.body || el.contains(now))) before.focus({ preventScroll: true })
    }
  }, [])
  return (
    <div
      ref={box}
      id="side-panel"
      // big, it stands in for the page: the skip link (components/Layout.tsx) lands here, as on <main>
      tabIndex={-1}
      data-testid="side-panel"
      data-expanded={expanded || undefined}
      data-floating=""
      className={clsx(
        'min-w-0 outline-none md:relative bg-surface',
        FLOAT_PANEL,
        // phones: a full-screen sheet over everything (no edge of its own), ending on the keyboard while it is up
        // (lib/viewport.ts --kb-inset)
        'max-md:fixed max-md:inset-0 max-md:bottom-[var(--kb-inset,0px)] max-md:z-40 max-md:pt-[var(--safe-top)] max-md:pb-[var(--safe-bottom)]',
        // floating: the frame's 12px top and bottom are out of the row's height
        expanded ? 'md:flex-1' : 'md:w-[var(--panel-w,min(42%,640px))] md:min-w-[320px]',
      )}
    >
      <div className={FLOAT_PANEL_CLIP}>{children}</div>
      {!expanded && <PanelDivider sizing={besideThread ? SIDE_PANEL_BESIDE_THREAD : SIDE_PANEL} label={t('preview.resize')} floating />}
    </div>
  )
}

/** ⤢ 크게 보기 / ⤡ 나란히 보기, left of a panel's ✕. Computers only: on a phone the panel is full screen already. */
export function PanelExpandButton() {
  const t = useT()
  const expanded = usePanelExpanded()
  return (
    <IconButton label={expanded ? t('preview.sideBySide') : t('preview.expand')} className="max-md:hidden" onClick={() => setPanelExpanded(!expanded)} data-testid="panel-expand">
      {expanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
    </IconButton>
  )
}
