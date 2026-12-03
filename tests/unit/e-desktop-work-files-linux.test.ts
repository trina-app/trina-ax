// Find work files on Linux (docs/AGENTS/plan/20261203-0700-windows-parity.md G10): the desktop's recently used list
// (GTK's recently-used.xbel) gives the files opened lately; the three folders and the places are walked as elsewhere.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseRecentXbel } from '../../desktop/src/common/work-index'
import { consentView } from '../../desktop/src/common/work-consent'
import { t } from '../../desktop/src/common/i18n'

const iso = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString()
const xbel = (items: { href: string; visited?: string; modified?: string }[]) => `<?xml version="1.0" encoding="UTF-8"?>
<xbel version="1.0" xmlns:bookmark="http://www.freedesktop.org/standards/desktop-bookmarks" xmlns:mime="http://www.freedesktop.org/standards/shared-mime-info">
${items.map((i) => `  <bookmark href="${i.href}" added="${iso(400)}" modified="${i.modified ?? iso(300)}"${i.visited ? ` visited="${i.visited}"` : ''}>
    <info><metadata owner="http://freedesktop.org"><mime:mime-type type="application/pdf"/></metadata></info>
  </bookmark>`).join('\n')}
</xbel>`

describe('parseRecentXbel', () => {
  test('local files with their last use, newest first; other schemes, relative and .. paths skipped', () => {
    const r = parseRecentXbel(xbel([
      { href: 'file:///home/ann/Documents/Plan%20Q1.docx', visited: iso(2) },
      { href: 'file:///home/ann/%EB%AC%B8%EC%84%9C/%EA%B2%AC%EC%A0%81%EC%84%9C.pdf', visited: iso(1) },
      { href: 'https://example.com/x.pdf', visited: iso(1) },
      { href: 'sftp://host/home/x.pdf' },
      { href: 'file:///home/ann/../etc/passwd' },
      { href: 'file:///home/ann/a&amp;b.txt', modified: iso(5) },
    ]))
    expect(r.map((x) => x.path)).toEqual(['/home/ann/문서/견적서.pdf', '/home/ann/Documents/Plan Q1.docx', '/home/ann/a&b.txt'])
    expect(r[0]!.used).toBeGreaterThan(r[1]!.used!)
  })
  test('garbage in: nothing out', () => {
    expect(parseRecentXbel('')).toEqual([])
    expect(parseRecentXbel('<bookmark href="file:///%E0%A4%A">')).toEqual([])
  })
})

describe('linuxRecent', () => {
  let home: string
  beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'linux-recent-')) })
  afterEach(() => rmSync(home, { recursive: true, force: true }))
  test('only under home, within the recent days, never hidden folders or apps\' data', async () => {
    mkdirSync(join(home, '.local', 'share'), { recursive: true })
    writeFileSync(join(home, '.local', 'share', 'recently-used.xbel'), xbel([
      { href: `file://${home}/Documents/Quote.pdf`, visited: iso(3) },
      { href: `file://${home}/.config/app/state.json`, visited: iso(3) },
      { href: `file://${home}/Documents/Old.pdf`, visited: iso(400) },
      { href: 'file:///tmp/elsewhere.pdf', visited: iso(1) },
    ]))
    const { linuxRecent } = await import('../../desktop/src/main/work-places-run')
    const r = await linuxRecent(home, {})
    expect(r.map((x) => x.path)).toEqual([`${home}/Documents/Quote.pdf`])
    expect(r[0]!.listed).toBe(true)
    // XDG_DATA_HOME wins when it is absolute
    expect(await linuxRecent(home, { XDG_DATA_HOME: join(home, 'nowhere') })).toEqual([])
  })
})

describe('the consent window on Linux', () => {
  test('recent files "anywhere in your home folder", no macOS words', () => {
    const v = consentView('en', 'linux', [{ id: 'documents', path: '/home/ann/Documents', oneDrive: false }], [])
    expect(v.places.at(-1)!.note).toBe(t('en', 'workFiles.recentWhereMac'))
    expect(JSON.stringify(v)).not.toContain('macOS')
    expect(JSON.stringify(v)).not.toContain('Mac')
  })
})
