// A link the app writes into an HTML string itself goes through one check (src/lib/safe-href.ts): only an absolute
// http, https, mailto or tel address becomes an href. The sheet preview's cell hyperlinks (shown with
// dangerouslySetInnerHTML in OfficeView) used to keep a javascript: address, escaped but live (security review 12-05).
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import * as XLSX from 'xlsx'
import { safeHref } from '../../src/lib/safe-href'
import { SHEET_READ_OPTIONS, sheetTableHtml } from '../../src/lib/sheetPreview'

describe('safeHref', () => {
  test('web, mail and phone addresses pass, escaped for an attribute', () => {
    expect(safeHref('https://example.com/a?b=1&c="2"')).toBe('https://example.com/a?b=1&amp;c=%222%22')
    expect(safeHref('http://example.com/')).toBe('http://example.com/')
    expect(safeHref('mailto:someone@example.com')).toBe('mailto:someone@example.com')
    expect(safeHref('tel:+1-555-0100')).toBe('tel:+1-555-0100')
  })

  test('script, data and other schemes, relative paths and junk are no link', () => {
    for (const bad of ['javascript:alert(1)', ' JavaScript:alert(1)', 'java\tscript:alert(1)', 'vbscript:msgbox(1)', 'data:text/html,<script>alert(1)</script>', 'file:///etc/passwd', '//evil.example/x', '/api/files', 'not a url', '', null, undefined]) {
      expect(safeHref(bad)).toBeNull()
    }
  })
})

describe('sheet preview hyperlinks', () => {
  function sheetWithLinks(links: string[]) {
    const ws = XLSX.utils.aoa_to_sheet([links.map((_, i) => `cell ${i}`)])
    links.forEach((target, c) => { ws[XLSX.utils.encode_cell({ r: 0, c })]!.l = { Target: target } })
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, 'S')
    const bytes = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer
    return XLSX.read(bytes, SHEET_READ_OPTIONS).Sheets.S!
  }

  test('a javascript: hyperlink in a cell is text, a web one stays a link', () => {
    const html = sheetTableHtml(XLSX, sheetWithLinks(['javascript:alert(document.cookie)', 'https://example.com/report', 'data:text/html,x']))
    expect(html).not.toContain('javascript:')
    expect(html).not.toContain('data:text')
    expect(html).toContain('<a href="https://example.com/report">cell 1</a>')
    expect(html).toContain('>cell 0</td>')
    expect(html).toContain('>cell 2</td>')
  })
})

describe('no raw href in an HTML string', () => {
  const root = join(import.meta.dir, '../../src')
  function files(dir: string): string[] {
    return readdirSync(dir).flatMap((n) => {
      const p = join(dir, n)
      return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(n) ? [p] : []
    })
  }

  test('every href="${…}" in web/src takes its value from safeHref', () => {
    const raw: string[] = []
    for (const f of files(root)) {
      const lines = readFileSync(f, 'utf8').split('\n')
      lines.forEach((line, i) => {
        // an href written into a string by interpolation (double or single quotes, or none)
        for (const m of line.matchAll(/href=\\?["']?\$\{\s*([^}]*)\}/g)) {
          // allowed: the value is a variable that was just set from safeHref on this line or one of the 3 lines above
          const v = m[1]!.trim()
          const near = lines.slice(Math.max(0, i - 3), i + 1).join('\n')
          if (/^[A-Za-z_$][\w$]*$/.test(v) && new RegExp(`\\b${v}\\b[^\\n]*safeHref\\(`).test(near)) continue
          if (/^safeHref\(/.test(v)) continue
          raw.push(`${f.slice(root.length + 1)}:${i + 1}: ${line.trim()}`)
        }
      })
    }
    expect(raw).toEqual([])
  })
})
