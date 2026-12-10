// Links inside documents drawn into the page (Word, PowerPoint, Excel previews; tab 5 "파일 응답 규칙"): a file can
// carry any link target (javascript:, data:, file:, a relative path into this app). After rendering, only absolute
// http(s) links keep their address, and a click on one opens a new tab without an opener (no question first). Links
// inside the document (#bookmark) scroll within the preview. Everything else stops being a link.

const XLINK = 'http://www.w3.org/1999/xlink'

/** The address of a link a document may open: absolute http(s) only. The one check for every link the app writes into
 * an HTML string itself (the sheet preview's cell hyperlinks); web/test/unit/safe-href.test.ts fails on a raw
 * href built by interpolation in web/src that does not take its value from here. */
export function safeHref(href: string | null | undefined): string | null {
  if (!href) return null
  const v = href.trim()
  if (!/^https?:\/\//i.test(v)) return null
  try {
    const u = new URL(v)
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null
  } catch {
    return null
  }
}

const rawHref = (a: Element) => a.getAttribute('href') ?? a.getAttributeNS(XLINK, 'href')

const REL = 'noopener noreferrer nofollow'

/**
 * Strip every link under `root` that is not http(s) or an in-document #anchor; make the rest open safely. Only
 * touches what needs changing, so running it again (from a MutationObserver) changes nothing.
 */
export function sanitizeLinks(root: ParentNode) {
  for (const a of root.querySelectorAll('a, area')) {
    const raw = rawHref(a)
    const anchor = raw !== null && raw.startsWith('#')
    const safe = anchor ? null : safeHref(raw)
    if (a.hasAttributeNS(XLINK, 'href') && !(anchor && a.getAttribute('href') === null)) a.removeAttributeNS(XLINK, 'href')
    if (a.hasAttribute('target')) a.removeAttribute('target')
    if (a.hasAttribute('ping')) a.removeAttribute('ping')
    if (anchor) continue
    if (safe) {
      if (a.getAttribute('href') !== safe) a.setAttribute('href', safe)
      if (a.getAttribute('rel') !== REL) a.setAttribute('rel', REL)
    } else if (a.hasAttribute('href')) a.removeAttribute('href')
  }
  // forms in a drawn document would post to this server with the person's cookie
  for (const f of root.querySelectorAll('form[action]')) f.removeAttribute('action')
}

// Everything else a drawn document must not carry into the app page (client review W-1, 2026-12-02). Office previews
// draw a file someone else made into this page: the app's CSP stops scripts, but markup alone can still lay a fake
// "sign in again" screen over the app, send same-origin GET requests (an image or a style's url()), or frame an app page.
// So, whatever the renderer (SheetJS, docx-preview, pptx-renderer): no active or form elements, no event or frame
// attributes, and media, CSS urls and SVG references only from the file itself (data:, blob:) or within it (#id).

/** Elements a drawn document never needs: removed with what is inside them. */
const DROP = new Set(['script', 'noscript', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'portal', 'form', 'input',
  'button', 'textarea', 'select', 'option', 'base', 'meta', 'link', 'dialog', 'template',
  // SVG animation sets attributes (an href) without a DOM change the observer would see
  'animate', 'set', 'animatemotion', 'animatetransform', 'animatecolor', 'discard'])
/** Attributes that load something: kept only for data:, blob: (and #id inside the document, for SVG). */
const LOADS = new Set(['src', 'srcset', 'poster', 'background', 'data', 'lowsrc', 'dynsrc', 'href', 'xlink:href'])
/** Attributes removed wherever they are. */
const NEVER = new Set(['formaction', 'srcdoc', 'action', 'ping', 'http-equiv', 'contenteditable'])
const WATCHED = ['href', 'xlink:href', 'action', 'target', 'src', 'srcset', 'poster', 'background', 'data', 'style', 'formaction', 'srcdoc', 'ping']

const fromFile = (v: string) => /^\s*(data:|blob:|#)/i.test(v)

/** CSS text with its escapes read (\75 is u, \@ is @) and line continuations dropped, as a browser reads it. */
function cssDecoded(css: string): string {
  return css
    .replace(/\\(\r\n|[\n\r\f])/g, '')
    .replace(/\\([0-9a-fA-F]{1,6})(\r\n|[ \t\n\r\f])?/g, (_m, hex: string) => {
      const n = parseInt(hex, 16)
      return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : '\ufffd'
    })
    .replace(/\\(.)/g, '$1')
}

/** Where a style text could load from: url(), src(), image(), image-set() and @import. */
const LOADERS = /url\(|src\(|(?:^|[^-\w])image\(|image-set\(|@import/gi
const loaders = (t: string) => (t.match(LOADERS) ?? []).length

/** A style text with every url() that is not the file's own (data:, blob:, #id) replaced by `none`, and no @import.
 * A text whose escapes hide a loader (\75 rl(, @\69mport) is dropped whole: only a crafted file writes that. */
export function safeCss(css: string): string {
  if (css.includes('\\') && loaders(cssDecoded(css)) !== loaders(css)) return ''
  return css
    .replace(/@import[^;]*;?/gi, '')
    .replace(/url\(\s*(['"]?)([\s\S]*?)\1\s*\)/gi, (m, _q: string, target: string) => (fromFile(target) ? m : 'none'))
    .replace(/image-set\(/gi, 'none(')
}

function sanitizeOne(e: Element): boolean {
  const name = e.localName.toLowerCase()
  if (DROP.has(name)) {
    e.remove()
    return false
  }
  const names = typeof e.getAttributeNames === 'function' ? e.getAttributeNames() : []
  for (const a of names) {
    const n = a.toLowerCase()
    const v = e.getAttribute(a) ?? ''
    if (n.startsWith('on') || NEVER.has(n)) e.removeAttribute(a)
    // a link's own href is sanitizeLinks's (http(s) or #id); everything else that loads stays inside the file
    else if (LOADS.has(n) && !((name === 'a' || name === 'area') && (n === 'href' || n === 'xlink:href')) && !fromFile(v)) e.removeAttribute(a)
    else if (n === 'style') {
      const c = safeCss(v)
      if (c !== v) e.setAttribute(a, c)
    }
  }
  if (name === 'style') {
    const t = e.textContent ?? ''
    const c = safeCss(t)
    if (c !== t) e.textContent = c
  }
  return true
}

/**
 * Remove from `root` (itself included) and everything under it what a drawn document must not carry. Only touches what
 * needs changing, so running it again (from a MutationObserver) changes nothing.
 */
export function sanitizeDrawn(root: Element) {
  const walk = (e: Element) => {
    if (!sanitizeOne(e)) return
    for (const c of [...e.children]) walk(c)
  }
  walk(root)
}

/**
 * Keep `el` safe while a library draws into it (some draw lazily): sanitize now and on every change, and handle
 * clicks on links before the document's own handlers. Returns the cleanup.
 */
export function guardLinks(el: HTMLElement, open: (url: string) => void = openExternal): () => void {
  sanitizeDrawn(el)
  sanitizeLinks(el)
  const mo = new MutationObserver((records) => {
    // only what changed is checked again (a renderer sets styles all the time); links are checked over the whole host
    for (const r of records) {
      // a <style> whose text changed is checked again as a whole
      const style = (r.type === 'attributes' ? null : r.target.nodeType === 1 ? r.target : r.target.parentNode) as Element | null
      if (style?.localName === 'style') sanitizeDrawn(style)
      if (r.type === 'childList') r.addedNodes.forEach((n) => { if (n.nodeType === 1) sanitizeDrawn(n as Element) })
      else if (r.type === 'attributes' && r.target.nodeType === 1) sanitizeDrawn(r.target as Element)
    }
    sanitizeLinks(el)
  })
  mo.observe(el, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: WATCHED })
  const onClick = (e: MouseEvent) => {
    const target = e.target as Element | null
    const a = target?.closest?.('a, area')
    if (!a || !el.contains(a)) return
    e.preventDefault()
    e.stopPropagation()
    const raw = rawHref(a)
    if (raw?.startsWith('#')) {
      const id = decodeURIComponent(raw.slice(1))
      const dest = !id ? undefined : [...el.querySelectorAll('[id], a[name]')].find((n) => n.id === id || n.getAttribute('name') === id)
      dest?.scrollIntoView({ block: 'start' })
      return
    }
    const safe = safeHref(raw)
    if (safe) open(safe)
  }
  el.addEventListener('click', onClick, true)
  el.addEventListener('auxclick', onClick, true)
  return () => {
    mo.disconnect()
    el.removeEventListener('click', onClick, true)
    el.removeEventListener('auxclick', onClick, true)
  }
}

export function openExternal(url: string) {
  window.open(url, '_blank', 'noopener,noreferrer')
}
