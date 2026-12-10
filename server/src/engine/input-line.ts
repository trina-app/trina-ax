// One message for a running engine's stdin (docs/AGENTS/plan/20261207-0147-background-work-and-steer.md, PR 3): the
// stream-json line Claude Code takes as a user message between tool calls. The server builds it from text only, and
// checks it with the same rule the launcher applies again (native/cmd/mycel-launcher/input.go validInputLine), so
// nothing but a person's plain text (or the server's own framed note) ever reaches a running engine this way: no
// control_request, no other type, no images or tool results, one line, at most INPUT_LINE_MAX bytes.

/** the launcher's maxInputLine */
export const INPUT_LINE_MAX = 1 << 20

/** The line for `text`, or null when it would be too long. JSON.stringify escapes every line break, so it is one line. */
export function inputLine(text: string): string | null {
  const line = JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] }, priority: 'next' })
  return Buffer.byteLength(line, 'utf8') <= INPUT_LINE_MAX ? line : null
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const exactKeys = (v: unknown, keys: string[]): v is Record<string, unknown> => isObject(v) && Object.keys(v).length === keys.length && keys.every((k) => Object.hasOwn(v, k))

/** Why the line may not go into a running engine, or null when it may (the launcher's rule; JSON.parse keeps the last of
 * a key given twice, so a line whose raw text holds a key twice is refused before it is read). */
export function inputLineProblem(line: string): string | null {
  if (!line) return 'empty'
  if (Buffer.byteLength(line, 'utf8') > INPUT_LINE_MAX) return 'too long'
  if (/[\r\n]/.test(line)) return 'more than one line'
  let v: unknown
  try { v = JSON.parse(line) } catch { return 'not JSON' }
  if (!exactKeys(v, ['type', 'message', 'priority'])) return 'keys'
  if (v.type !== 'user') return 'type'
  if (v.priority !== 'next') return 'priority'
  const m = v.message
  if (!exactKeys(m, ['role', 'content']) || m.role !== 'user') return 'message'
  if (!Array.isArray(m.content) || !m.content.length) return 'content'
  for (const b of m.content) if (!exactKeys(b, ['type', 'text']) || b.type !== 'text' || typeof b.text !== 'string') return 'content'
  // a key twice anywhere: the line the server built never has one (JSON.stringify of an object)
  if (line !== JSON.stringify(v)) return 'not in its plain form'
  return null
}
