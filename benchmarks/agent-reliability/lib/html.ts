// SPDX-License-Identifier: AGPL-3.0-only
// Small helpers the fictional sites share.

export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))

export const html = (body: string, status = 200, headers: Record<string, string> = {}) =>
  new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8', ...headers } })

export const redirect = (to: string, headers: Record<string, string> = {}) => new Response(null, { status: 302, headers: { location: to, ...headers } })

/** A short reference like `MK-4F7Q2A`. */
export const ref = (prefix: string) => `${prefix}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`

export const fmtTime = (t: number) => new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })

/** Form fields of a POST (urlencoded or multipart) as plain strings. */
export async function form(req: Request): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  try {
    const f = await req.formData()
    f.forEach((v, k) => { out[k] = typeof v === 'string' ? v : v.name })
  } catch {
    try { Object.assign(out, await req.json()) } catch { /* empty body */ }
  }
  return out
}
