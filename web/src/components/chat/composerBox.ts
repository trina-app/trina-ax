// The message box's shared look: the AI chat's (Composer.tsx, pages/Chat.tsx) and a room's (rooms/RoomComposer.tsx) have
// the same corner and the same side space (QA TC-1641), so one place holds them.

/** the box's corner: 20px, soft but still a box once it grows to several lines (was 24px, a pill;
 * docs/decisions/20261211-ui-polish-composer.md) */
export const composerRadius = 'rounded-[1.25rem]'
/** a control in the box's row (attach, the AI picker, the mic, the box's own choices) and the chat header's folder
 * chip: one height, 32px, and one 8px corner */
export const composerControl = 'h-8 rounded-lg'
/** an icon-only control there (attach, the mic): 32 × 32px; `!` because IconButton's own corner and padding come first
 * in its class list and Tailwind does not merge classes */
export const composerIconControl = 'size-8 rounded-lg! p-0!'
/** the space at the box's sides */
export const composerInset = 'px-4'
