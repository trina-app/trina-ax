// terminal_files on the desktop (desktop/src/main/terminal.ts, docs/decisions/20261201-terminal-shared-heavy-jobs.md,
// security review of #919): what may go out is read from one handle opened without following a symlink, a regular file
// with one link only; names and paths never hidden, node_modules (any case), .git or an app's data; new files are
// written beside, never over, one that is there.
import { afterAll, describe, expect, test } from 'bun:test'
import { linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { appDataRoots, outFile, readOneLink, safeFileName, secretFile, underAppData, writeNew } from '../../desktop/src/main/terminal'
import { secretRoots } from '../../desktop/src/common/terminal-rules'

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
  test('paths: hidden, node_modules in any case, outside: refused; a project folder named library is fine', () => {
    mkdirSync(join(folder, 'src', 'library'), { recursive: true })
    writeFileSync(join(folder, 'src', 'library', 'a.txt'), 'a')
    mkdirSync(join(folder, 'Node_Modules'), { recursive: true })
    writeFileSync(join(folder, 'Node_Modules', 'x.js'), 'x')
    for (const p of ['Node_Modules/x.js', '.env', '../outside/secret', '/etc/hosts', '~/x'])
      expect(outFile(folder, p), p).toBeNull()
    expect(outFile(folder, 'a.mp4')).toBe(join(folder, 'a.mp4'))
    expect(outFile(folder, 'src/library/a.txt')).toBe(join(folder, 'src', 'library', 'a.txt'))
  })
  test('the person\'s app-data folders by their real path: nothing goes out of them, whatever its name', () => {
    const home = join(base, 'home')
    mkdirSync(join(home, 'Library', 'Cookies'), { recursive: true })
    writeFileSync(join(home, 'Library', 'Cookies', 'c'), 'c')
    const roots = appDataRoots(home, {}, 'darwin')
    expect(underAppData(realpathSync(join(home, 'Library', 'Cookies')), roots)).toBe(true)
    expect(outFile(join(home, 'Library'), 'Cookies/c', roots)).toBeNull()
    expect(underAppData(join(folder, 'src', 'library'), roots)).toBe(false)
    expect(appDataRoots('/home/x', { APPDATA: 'C:\\Users\\x\\AppData\\Roaming', LOCALAPPDATA: 'C:\\Users\\x\\AppData\\Local' }, 'win32')).toContain('C:\\Users\\x\\AppData\\Roaming')
    expect(appDataRoots('/home/x', {}, 'linux')).toContain('/home/x/.config')
  })
  test('another letter case reaches the same app data on Mac and Windows (node keeps the case given: review of #1514)', () => {
    // node's realpathSync returns `library/Preferences` as written on a Mac disk that ignores case: compared folded
    const mac = ['/Users/me/Library']
    for (const p of ['/Users/me/library/Preferences', '/Users/me/LIBRARY/Cookies/c', '/users/ME/Library']) expect([p, underAppData(p, mac, 'darwin')]).toEqual([p, true])
    expect(underAppData('/Users/me/library-notes/a.txt', mac, 'darwin')).toBe(false)
    // Linux disks tell case apart: another folder there
    expect(underAppData('/home/me/.Config/x', ['/home/me/.config'], 'linux')).toBe(false)
    expect(underAppData('/home/me/.config/x', ['/home/me/.config'], 'linux')).toBe(true)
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

describe('out of the home folder (a chat with no folder: docs/decisions/20261215-chat-any-folder.md)', () => {
  test('a secret place or a secret\'s file is refused, by its name and through a link; other files are fine', () => {
    const home = join(base, 'home')
    mkdirSync(join(home, 'Library', 'Keychains'), { recursive: true })
    mkdirSync(join(home, 'Documents'), { recursive: true })
    writeFileSync(join(home, 'Library', 'Keychains', 'login.keychain-db'), 'k')
    writeFileSync(join(home, 'Documents', 'report.pdf'), 'r')
    writeFileSync(join(home, 'Documents', 'server.pem'), 'p')
    writeFileSync(join(home, 'Documents', 'credentials.json'), 'c')
    symlinkSync(join(home, 'Library', 'Keychains', 'login.keychain-db'), join(home, 'Documents', 'innocent.txt'))
    const roots = secretRoots(home)
    expect(secretFile(join(home, 'Documents', 'report.pdf'), roots)).toBe(false)
    for (const p of ['Library/Keychains/login.keychain-db', 'Documents/server.pem', 'Documents/credentials.json', 'Documents/innocent.txt'])
      expect([p, secretFile(join(home, p), roots)]).toEqual([p, true])
  })
})
