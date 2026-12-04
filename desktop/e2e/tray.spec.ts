// The app after its window closes (main.ts window-all-closed, main/tray.ts): on Windows and Linux it keeps running in
// the notification area, as a Mac app stays in the Dock; Quit still ends it. MYCEL_DESKTOP_NO_TRAY=1 keeps the old
// "closing the last window quits".
import { once } from 'node:events'
import { expect, test } from '@playwright/test'
import { close, launch, newUserData, stopLeftoverApps } from './helpers'

stopLeftoverApps()

const exitsWithin = (proc: ReturnType<Awaited<ReturnType<typeof launch>>['process']>, ms: number) =>
  Promise.race([once(proc, 'exit').then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), ms))])

test('closing the window leaves the app running (Windows, Linux); Quit ends it', async () => {
  test.skip(process.platform === 'darwin', 'a Mac keeps the Dock')
  const app = await launch(newUserData('en'))
  try {
    const proc = app.process()
    await app.firstWindow()
    await app.evaluate(({ BrowserWindow }) => { for (const w of BrowserWindow.getAllWindows()) w.close() })
    expect(await exitsWithin(proc, 3000), 'the app quit when its window closed').toBe(false)
    expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(0)
    await app.evaluate(({ app: a }) => a.quit()).catch(() => {})
    expect(await exitsWithin(proc, 8000), 'Quit did not end the app').toBe(true)
  } finally { await close(app) }
})

test('MYCEL_DESKTOP_NO_TRAY=1: closing the last window quits', async () => {
  test.skip(process.platform === 'darwin', 'a Mac keeps the Dock')
  const app = await launch(newUserData('en'), { MYCEL_DESKTOP_NO_TRAY: '1' })
  try {
    const proc = app.process()
    await app.firstWindow()
    await app.evaluate(({ BrowserWindow }) => { for (const w of BrowserWindow.getAllWindows()) w.close() }).catch(() => {})
    expect(await exitsWithin(proc, 8000)).toBe(true)
  } finally { await close(app) }
})
