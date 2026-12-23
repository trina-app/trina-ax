// A WebSocket frame too large for a team reached through the relay goes over HTTPS instead
// (docs/decisions/20261223-large-frames-over-http.md). The relay takes at most RELAY_CLIENT_WS_CAP (4 MB, never under
// 1 MiB) per message from a browser and closes the socket with 1009 past it, while a direct connection takes Bun's
// 16 MB; a request body it streams with flow control and no cap of its own. Used by the extension's socket
// (chrome.ts CHROME_FRAMES_PATH) and the app's (ws.ts WS_FRAMES_PATH).

/** a frame larger than this (UTF-8 bytes) goes by POST: well under the relay's smallest message cap (1 MiB) */
export const FRAME_POST_BYTES = 1_000_000
/** the largest frame a POST takes (a browser.result: 20 items of up to 20 MB images or 2 MB text; as POST
 * /api/browser/results) */
export const FRAME_POST_LIMIT = 25 * 1024 * 1024

/** The frame's size in UTF-8 bytes, counted only when it could be over `limit` (a string of n characters is n to 3n bytes). */
export function frameOverPostSize(json: string, limit = FRAME_POST_BYTES): boolean {
  if (json.length > limit) return true
  if (json.length * 3 <= limit) return false
  return new TextEncoder().encode(json).length > limit
}
