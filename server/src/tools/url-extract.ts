// The links and bare site names a text holds, as the web address gate reads them (tools/url-gate.ts) and as
// chat/typed-text.ts reads the AI's words: one set of extractors, so what is left out of the typed part is exactly what
// the gate would take from it. Loads only tldts.
import { parse } from 'tldts'

/** The URL as compared: parsed, without the #fragment (never sent). null for anything that is not http(s). */
export function normUrl(raw: string): string | null {
  let u: URL
  try { u = new URL(raw) } catch { return null }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
  u.hash = ''
  return u.href
}

const URL_START = /https?:\/\//gi
const STOP = new Set([...' \t\r\n<>"\'`'])
const TRAIL = new Set([...'.,;:!?)]}\'"*_'])

/** Every http(s) URL written out in a text (one forward scan, no backtracking). */
export function extractUrls(text: string, max = 10_000): string[] {
  const out: string[] = []
  URL_START.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = URL_START.exec(text)) && out.length < max) {
    let end = m.index + m[0].length
    while (end < text.length && !STOP.has(text[end]!) && text.charCodeAt(end) > 0x20) end++
    let s = text.slice(m.index, end)
    URL_START.lastIndex = end
    // "(see https://x.example/a)." and markdown "[t](https://x.example/a)": drop closing punctuation, but keep a
    // ")" that closes a "(" inside the URL (wikipedia-style paths)
    while (s.length && TRAIL.has(s[s.length - 1]!)) {
      if (s.endsWith(')') && s.split('(').length >= s.split(')').length) break
      s = s.slice(0, -1)
    }
    const n = normUrl(s)
    if (n) out.push(n)
  }
  return out
}

/** endings that are real top-level domains but read as file names in a message ("intro.md", "report.pdf") */
const FILE_ENDINGS = new Set(['md', 'txt', 'pdf', 'docx', 'xlsx', 'pptx', 'hwp', 'zip', 'png', 'jpg', 'csv', 'json', 'py', 'js', 'ts', 'sh', 'html'])
const BARE_HOST = /(?<![\w@./:\\-])((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62})(?![\w@-]|\.[a-z0-9])/gi
/** A site name typed without https:// ("ai.jdrtour.com", docs/decisions/20261129-connect-for-non-developers.md): the
 * address of its first page, https://<host>/, only. A real domain (tldts, ICANN), not a file name, not an e-mail. */
export function typedHosts(text: string, max = 50): string[] {
  const out: string[] = []
  for (const m of text.matchAll(BARE_HOST)) {
    const host = m[1]!.toLowerCase()
    const p = parse(host)
    if (!p.isIcann || p.isIp || !p.domain || FILE_ENDINGS.has(p.publicSuffix ?? '')) continue
    const u = normUrl(`https://${host}/`)
    if (u && !out.includes(u)) out.push(u)
    if (out.length >= max) break
  }
  return out
}

