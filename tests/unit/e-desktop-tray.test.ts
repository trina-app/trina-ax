// Windows and Linux keep the app in the tray after its window closes, as a Mac keeps it in the Dock
// (desktop/src/main/tray.ts, docs/AGENTS/plan/20261203-0700-windows-parity.md G0).
import { describe, expect, mock, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { STRINGS, UI_LOCALES, t } from '../../desktop/src/common/i18n'
import { electronMock } from '../fixtures/electron-mock'

// the shared mock (bun keeps one module for the run, and other files' modules link against it too)
mock.module('electron', () => electronMock())
const { keepsRunningInTray } = await import('../../desktop/src/main/tray')

const main = fs.readFileSync(path.join(import.meta.dir, '../../desktop/src/main/main.ts'), 'utf8')

describe('tray', () => {
  test('Windows and Linux keep running; a Mac keeps its Dock; tests can turn it off', () => {
    expect(keepsRunningInTray('win32', {})).toBe(true)
    expect(keepsRunningInTray('linux', {})).toBe(true)
    expect(keepsRunningInTray('darwin', {})).toBe(false)
    expect(keepsRunningInTray('win32', { MYCEL_DESKTOP_NO_TRAY: '1' })).toBe(false)
  })
  test('the last window closing does not quit when the tray is there', () => {
    expect(fs.readFileSync(path.join(import.meta.dir, '../../desktop/src/main/tray.ts'), 'utf8')).toContain('get active(): boolean { return this.tray !== null }')
    const h = main.slice(main.indexOf("app.on('window-all-closed'"))
    expect(h).toMatch(/if \(process\.platform === 'darwin'\) return\s*\/\/[^\n]*\n\s*if \(appTray\?\.active\) return appTray\.closedToTray\(\)\s*app\.quit\(\)/)
  })
  test('starting the app again or a link brings the window back while it runs in the tray', () => {
    expect(main).toMatch(/else if \(windowStarted && !win && !linkFromArgv\(argv\)\) \{[\s\S]{0,300}void createWindow\(\)/)
    expect(main).toContain('if (windowStarted && !win && appTray) void createWindow()')
  })
  test('Quit is in the Window menu off a Mac (Windows too, not only Linux) and in the tray', () => {
    expect(main).toContain("{ type: 'separator' as const }, { role: 'quit' as const, label: tr('menu.quit'), accelerator: 'Ctrl+Q' }]),")
    expect(fs.readFileSync(path.join(import.meta.dir, '../../desktop/src/main/tray.ts'), 'utf8')).toContain("t(L, 'menu.quit')")
  })
  test('the tray words in every app language', () => {
    for (const { id } of UI_LOCALES) {
      expect(STRINGS[id]['tray.open']).toContain('{app}')
      expect(STRINGS[id]['tray.stillRunning']).toContain('{app}')
    }
    expect(t('ko', 'tray.stillRunning')).not.toContain('(는)')
  })
})
