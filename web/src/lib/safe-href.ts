// One check for every link the app writes into an HTML string itself (a spreadsheet cell's hyperlink in the sheet
// preview, shown with dangerouslySetInnerHTML): only an absolute web, mail or phone address becomes an href, as in
// answers (markdown.ts classifyLink, Markdown.tsx urlTransform). A javascript:, data: or vbscript: address, or one that
// does not parse, is no link: the caller shows its text. web/test/unit/safe-href.test.ts fails on a raw `href="${` in
// web/src that does not go through here.

/** The schemes a link the app writes may have (markdown.ts classifyLink uses the same set) */
export const SAFE_SCHEMES: ReadonlySet<string> = new Set(['http:', 'https:', 'mailto:', 'tel:'])

/** The address as an href, escaped for an HTML attribute, when it is absolute http, https, mailto or tel; else null */
export function safeHref(url: string | null | undefined): string | null {
  if (!url) return null
  let u: URL
  try { u = new URL(url.trim()) } catch { return null }
  if (!SAFE_SCHEMES.has(u.protocol)) return null
  return u.href.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}
