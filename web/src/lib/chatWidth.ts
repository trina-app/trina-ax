// The person's chat width (Settings > 화면 > 채팅 너비; docs/decisions/20261211-settings-groups-appearance.md): how wide
// the column of an AI chat and a room is, with their message boxes. Two steps, no "full": a Korean line of 100+
// characters is hard to read. Saved in the person's prefs (`chatWidth`), so every device they sign in on gets it; shown
// as `<html data-chat-width="wide">`, which sets `--chat-max` (index.css). The column is that width plus its 1rem padding
// on each side (`--chat-col`), in rem, so the text size scales it with the text.
import { ChatWidth } from '@mycel/shared/api'

export const CHAT_WIDTHS: readonly ChatWidth[] = ChatWidth.options

/** The text column's width of each step, in rem (index.css `--chat-max`). */
export const CHAT_WIDTH_REM: Record<ChatWidth, number> = { default: 46, wide: 64 }

/** The column's padding on each side, in rem (Chat.tsx, Room.tsx: `px-4`). */
export const CHAT_PAD_REM = 1

/** The column's whole width in px, its padding included, at a root font size of `rootPx` (16 at 기본). */
export const chatColumnPx = (width: ChatWidth, rootPx = 16): number => (CHAT_WIDTH_REM[width] + 2 * CHAT_PAD_REM) * rootPx

/** The root font size in px now (the text size's, lib/textSize.ts); 16 outside a page. */
export function rootFontPx(): number {
  if (typeof document === 'undefined') return 16
  const px = parseFloat(getComputedStyle(document.documentElement).fontSize)
  return Number.isFinite(px) && px > 0 ? px : 16
}

/** Shows the width on the page: the attribute only for a width other than the default, so the page is as before it. */
export function applyChatWidth(width: ChatWidth | undefined) {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  if (width && width !== 'default') root.dataset.chatWidth = width
  else delete root.dataset.chatWidth
}
