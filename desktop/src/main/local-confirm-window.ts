// The app's own "Connect this program?" window with a field for each value the program needs (common/local-confirm.ts).
// A small modal window over the app window (a sheet on macOS) that loads src/ui/local-confirm.html from the app's own
// mycel-ui:// scheme (files of the app bundle, never the team server) with preload/local-confirm.ts. The team page can
// neither read nor answer it: the two channels below answer only a window this file opened, at its own address, in its
// top frame. Closing it in any way, Escape, or a crash of its page is a no.
import { BrowserWindow, ipcMain, type BaseWindow, type IpcMainEvent, type WebContents } from 'electron'
import { PRODUCT } from '@mycel/shared/product'
import { LOCAL_CONFIRM_URL, localConfirmSender, readAnswer, type LocalConfirmView } from '../common/local-confirm'
import { APP_WEB_PREFERENCES, guardUiView } from './security'

const WIDTH = 560

interface Open { view: LocalConfirmView; done: (values: Record<string, string> | null) => void }
const open = new Map<WebContents, Open>()

let wired = false
function wire() {
  if (wired) return
  wired = true
  ipcMain.on('local-confirm:view', (e: IpcMainEvent) => {
    e.returnValue = localConfirmSender(e, open) ? open.get(e.sender)!.view : null
  })
  ipcMain.on('local-confirm:answer', (e: IpcMainEvent, answer: unknown) => {
    if (!localConfirmSender(e, open)) return
    const o = open.get(e.sender)!
    o.done(readAnswer(o.view.fields, answer))
  })
}

/** Open the window over `parent` and wait: the typed values on Connect, null on anything else. */
export function askLocalConfirm(o: { parent: BaseWindow; preload: string; view: LocalConfirmView }): Promise<Record<string, string> | null> {
  wire()
  const mac = process.platform === 'darwin'
  const w = new BrowserWindow({
    parent: o.parent,
    modal: true,
    show: false,
    width: WIDTH,
    height: 480,
    useContentSize: true,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    title: PRODUCT.displayName,
    webPreferences: { preload: o.preload, ...APP_WEB_PREFERENCES, partition: 'mycel-ui' },
  })
  w.setMenu?.(null)
  const wc = w.webContents
  guardUiView(wc)
  let resolve!: (v: Record<string, string> | null) => void
  const result = new Promise<Record<string, string> | null>((r) => (resolve = r))
  let settled = false
  const done = (values: Record<string, string> | null) => {
    if (settled) return
    settled = true
    open.delete(wc)
    resolve(values)
    if (!w.isDestroyed()) w.close()
  }
  open.set(wc, { view: o.view, done })
  wc.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && input.key === 'Escape') { e.preventDefault(); done(null) }
  })
  wc.on('render-process-gone', () => done(null))
  w.on('closed', () => done(null))
  wc.once('did-finish-load', async () => {
    const h = await wc.executeJavaScript('[...document.getElementById("root").children].reduce((a, c) => a + c.scrollHeight, 0)').catch(() => 480)
    if (w.isDestroyed()) return
    const room = o.parent.isDestroyed() ? 720 : o.parent.getContentBounds().height - 40
    w.setContentSize(WIDTH, Math.round(Math.max(260, Math.min(Number(h) || 480, room, 760))))
    if (!mac) w.center()
    w.show()
    w.focus()
  })
  wc.once('did-fail-load', () => done(null))
  void wc.loadURL(LOCAL_CONFIRM_URL).catch(() => done(null))
  return result
}
