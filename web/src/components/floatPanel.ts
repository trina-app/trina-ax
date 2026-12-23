// The one frame of every panel on the right of a page on computers (docs/decisions/20261211-right-panel-floating.md,
// as T3 Code's thread details card): the side panel (components/SidePanelFrame.tsx: a file, an artifact, the Browser)
// and a room's or a chat's column beside it (components/rooms/RoomSideColumn.tsx: a thread, the side chat, the room's
// files, a chat's comments). From md up it floats: 12px in from the window's top, right and bottom, an 8px gap to the
// page on its left (the divider's grab sits in it, components/PanelDivider.tsx `floating`), 20px corners like the
// composer's, the popup shadow whose 1px ring is its edge (--c-shadow-pop), and it slides in 12px and fades over 200ms
// (none under reduced motion, index.css). Phones (< 768px) keep their full-screen sheet with the same slide-in.

/** The floating box: margins, corners, the shadow and the open motion. Its contents go in FLOAT_PANEL_CLIP. Its
 * margins left and right add up to lib/panelWidth.ts FLOAT_GUTTER: change the two together. */
export const FLOAT_PANEL = 'md:my-3 md:mr-3 md:ml-2 md:rounded-[20px] md:shadow-pop animate-panel-in'

/** Inside the box: clips what it shows (an iframe, a PDF, a header's background) to the rounded corners. */
export const FLOAT_PANEL_CLIP = 'flex h-full min-h-0 min-w-0 flex-1 flex-col md:overflow-hidden md:rounded-[inherit]'

/** The header of a side panel (a file, an artifact, the Browser), as the room panels' headers: 48px, the title at 14px. */
export const PANEL_HEAD = 'flex h-12 shrink-0 items-center gap-2 border-b border-line-soft pr-2 pl-4'

/** Whether a panel opened now may take the keyboard: only after a click or a key on a control, never while the person
 * types (an artifact the AI writes opens by itself: the message box keeps its focus). */
export function mayTakeFocus(active: Element | null): boolean {
  if (!active || active === active.ownerDocument?.body) return false
  if ((active as HTMLElement).isContentEditable) return false
  const tag = active.tagName
  if (tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BODY') return false
  if (tag === 'INPUT') {
    const type = (active as HTMLInputElement).type
    return type === 'button' || type === 'checkbox' || type === 'radio' || type === 'submit'
  }
  return true
}
