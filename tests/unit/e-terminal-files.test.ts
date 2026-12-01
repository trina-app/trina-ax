// terminal_files on the desktop (desktop/src/main/terminal.ts, docs/decisions/20261201-terminal-shared-heavy-jobs.md,
// security review of #919): what may go out is read from one handle opened without following a symlink, a regular file
// with one link only; names and paths never hidden, node_modules (any case), .git or an app's data; new files are
// written beside, never over, one that is there.
import { afterAll, describe, expect, test } from 'bun:test'
import { linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { outFile, readOneLink, safeFileName, writeNew } from '../../desktop/src/main/terminal'

const base = realpathSync(mkdtempSync(join(tmpdir(), 'term-files-')))
const folder = join(base, 'Site')
const outside = join(base, 'outside')
mkdirSync(folder)
mkdirSync(outside)
afterAll(() => { if (base.startsWith(realpathSync(tmpdir()))) rmSync(base, { recursive: true, force: true }) })

describe('out: one handle, one link', () => {
  test('a plain file is read from the handle that was checked', () => {
    writeFileSync(join(folder, 'a.mp4'), 'video')
    expect(readOneLink(join(folder, 'a.mp4'), 100).toString()).toBe('video')
    expect(() => readOneLink(join(folder, 'a.mp4'), 2)).toThrow()
  })
  test('a hard link (two links) and a symlink are refused', () => {
    writeFileSync(join(outside, 'secret'), 'secret')
    linkSync(join(outside, 'secret'), join(folder, 'hard.txt'))
    symlinkSync(join(outside, 'secret'), join(folder, 'sym.txt'))
    expect(() => readOneLink(join(folder, 'hard.txt'), 100)).toThrow()
    expect(() => readOneLink(join(folder, 'sym.txt'), 100)).toThrow()
    expect(outFile(folder, 'sym.txt')).toBeNull()
  })
  test('paths: hidden, node_modules in any case, an app\'s data, outside: refused', () => {
    mkdirSync(join(folder, 'Library'), { recursive: true })
    writeFileSync(join(folder, 'Library', 'Cookies'), 'c')
    mkdirSync(join(folder, 'Node_Modules'), { recursive: true })
    writeFileSync(join(folder, 'Node_Modules', 'x.js'), 'x')
    for (const p of ['Library/Cookies', 'Node_Modules/x.js', 'x/AppData/y', 'Application Support/z', '.env', '../outside/secret', '/etc/hosts', '~/x'])
      expect(outFile(folder, p), p).toBeNull()
    expect(outFile(folder, 'a.mp4')).toBe(join(folder, 'a.mp4'))
  })
})

describe('in: names and never over a file', () => {
  test('names', () => {
    expect(safeFileName('team/clip.mp4')).toBe('clip.mp4')
    for (const n of ['.zshrc', 'NODE_MODULES', 'node_modules', 'a​b'.replace('​', '') === 'ab' ? '.git' : '.git', ''])
      expect(safeFileName(n), n).toBeNull()
  })
  test('a taken name gets " (2)"; a symlink with the name is never written through', () => {
    expect(writeNew(folder, 'clip.txt', new TextEncoder().encode('1'))).toBe('clip.txt')
    expect(writeNew(folder, 'clip.txt', new TextEncoder().encode('2'))).toBe('clip (2).txt')
    expect(readFileSync(join(folder, 'clip.txt'), 'utf8')).toBe('1')
    symlinkSync(join(outside, 'target'), join(folder, 'link.txt'))
    expect(writeNew(folder, 'link.txt', new TextEncoder().encode('x'))).toBe('link (2).txt')
  })
})
