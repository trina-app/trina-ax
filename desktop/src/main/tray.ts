// The app after its window closes, on Windows and Linux (docs/AGENTS/plan/20261203-0700-windows-parity.md G0): on a Mac
// the app stays in the Dock when the window is closed, so the Chrome pairing, the side panel's engines and the updater
// keep going and one click on the Dock brings the window back. Windows and Linux have no Dock: the app keeps running
// with an icon in the notification area (tray), whose click opens the window again and whose menu has Quit. The first
// time the window closes into it, one quiet balloon says so (Windows); never a dialog.
import fs from 'node:fs'
import path from 'node:path'
import { app, Menu, nativeImage, Tray, type NativeImage } from 'electron'
import { PRODUCT } from '@mycel/shared/product'
import { t, type UiLocale } from '../common/i18n'
import { debug } from './debug'

/** Windows and Linux keep running in the tray after the last window closes; a Mac keeps its Dock. Tests that need the
 * old "closing quits" set MYCEL_DESKTOP_NO_TRAY=1. */
export function keepsRunningInTray(platform: NodeJS.Platform, env: NodeJS.ProcessEnv): boolean {
  if (env.MYCEL_DESKTOP_NO_TRAY === '1') return false
  return platform === 'win32' || platform === 'linux'
}

/** the flag file of "the tray balloon was shown once" */
export const TRAY_HINT_FILE = 'tray-hint-shown'

export interface AppTrayDeps {
  userData: string
  /** the folder of the tray icon pictures (dist/tray: tray.png and its @1.5x and @2x sizes) */
  iconDir: string
  locale: () => UiLocale
  open: () => void
  quit: () => void
}

export class AppTray {
  private tray: Tray | null = null

  constructor(private d: AppTrayDeps) {}

  /** the icon is in the notification area (start() made it) */
  get active(): boolean { return this.tray !== null }

  /** the icon: Linux the installed hicolor icon (.deb) first; then the app icon the app carries (dist/tray), at the
   * screen's scale; the program's own icon last. Windows' icon of the program file was a generic window (QA 2026-12-04). */
  private async icon(): Promise<NativeImage> {
    if (process.platform === 'linux') {
      for (const size of ['32x32', '24x24', '48x48']) {
        const p = path.join('/usr/share/icons/hicolor', size, 'apps', `${path.basename(process.execPath)}.png`)
        if (fs.existsSync(p)) { const img = nativeImage.createFromPath(p); if (!img.isEmpty()) return img }
      }
    }
    const own = nativeImage.createFromPath(path.join(this.d.iconDir, 'tray.png'))
    if (!own.isEmpty()) return own
    try {
      const img = await app.getFileIcon(process.execPath, { size: 'small' })
      if (!img.isEmpty()) return img
    } catch { /* below */ }
    return nativeImage.createEmpty()
  }

  async start(): Promise<void> {
    if (this.tray) return
    const img = await this.icon()
    try {
      this.tray = new Tray(img)
    } catch (err) {
      debug('tray failed', String(err))
      return
    }
    this.tray.setToolTip(PRODUCT.displayName)
    // Windows: a click opens the window, the right click shows the menu; Linux trays show the menu on a click
    this.tray.on('click', () => this.d.open())
    this.tray.on('double-click', () => this.d.open())
    this.menu()
  }

  /** the menu again (the app's language changed) */
  menu() {
    if (!this.tray) return
    const L = this.d.locale()
    this.tray.setContextMenu(Menu.buildFromTemplate([
      { id: 'tray-open', label: t(L, 'tray.open'), click: () => this.d.open() },
      { type: 'separator' },
      { id: 'tray-quit', label: t(L, 'menu.quit'), click: () => this.d.quit() },
    ]))
  }

  /** the window was closed into the tray: the first time ever, one balloon (Windows) */
  closedToTray() {
    if (!this.tray || process.platform !== 'win32') return
    const flag = path.join(this.d.userData, TRAY_HINT_FILE)
    if (fs.existsSync(flag)) return
    try { fs.writeFileSync(flag, '') } catch { return }
    const L = this.d.locale()
    try {
      // no `icon`: the balloon shows the tray's own icon (the app icon above); with a custom icon Windows 11 drops the
      // balloon altogether (QA PC 2026-12-04)
      this.tray.displayBalloon({ title: PRODUCT.displayName, content: t(L, 'tray.stillRunning'), noSound: true, respectQuietTime: true })
    } catch (err) { debug('tray balloon failed', String(err)) }
  }

  stop() {
    this.tray?.destroy()
    this.tray = null
  }
}
