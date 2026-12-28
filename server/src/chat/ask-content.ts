// What an AI's question is about (ask_user `content`), as the server writes it into the answer above the card
// (chat/turn.ts showAskContent, docs/decisions/20261216-ask-shows-content.md).

const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/

/** The text as the answer holds it: each line of a draft stays a line (To, Cc, Subject, a signature: Markdown runs single
 * line breaks together, so each gets a hard break), and a code block left open is closed, so it never takes in the rest
 * of the answer. Lines inside a code block stay as they are. */
export function askContentText(content: string): string {
  const lines = content.trim().replace(/\r\n?/g, '\n').split('\n')
  let open: string | null = null
  const out = lines.map((line, i) => {
    const f = FENCE.exec(line)
    if (open !== null) {
      if (f && f[1]![0] === open[0] && f[1]!.length >= open.length && !f[2]!.trim()) open = null
      return line
    }
    if (f && !(f[1]![0] === '`' && f[2]!.includes('`'))) { open = f[1]!; return line }
    const next = lines[i + 1]
    return line.trim() && next?.trim() && !FENCE.test(next) ? `${line.trimEnd()}  ` : line
  })
  if (open !== null) out.push(open)
  return out.join('\n')
}

/** The words of a text line by line, without Markdown's marks (a quote, a heading, a list mark, bold, code) and without
 * blank lines and spacing. Everything else counts: a full stop or a comma moved in a price is another text. */
function plain(text: string): string {
  return text.split('\n')
    .map((l) => l.replace(/^\s*(?:(?:>|#{1,6}\s|[-*+•]\s)\s*)+/, '').replace(/\*\*|__|~~|`/g, '').replace(/(?<![\p{L}\p{N}])[*_]|[*_](?![\p{L}\p{N}])/gu, '').replace(/\\$/, '').replace(/\s+/g, ' ').trim())
    .filter(Boolean).join('\n')
}

/** Is `content` already the last thing the person sees (all of `latest`, or its last lines after a line of the AI's)? An
 * earlier version further up, a shorter or longer one, or one with another figure is not: it is shown. `asked`: what is in
 * view is what an earlier question was about, so only that same text counts (a draft without its To and Cc lines ends the
 * same way). */
export function alreadyShown(latest: string, content: string, asked: string | null = null): boolean {
  const a = plain(latest), b = plain(content)
  if (!b) return false
  return asked !== null ? plain(asked) === b : a === b || a.endsWith('\n' + b)
}
