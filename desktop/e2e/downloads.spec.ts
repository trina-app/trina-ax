// Download progress in the desktop app (src/main/downloads.ts, docs/decisions/20261212-download-progress.md), through
// the real bridge: a page that listens hears the start (the address it asked for), progress and the end; 취소 stops a
// running download and leaves no file; 열기 opens a safe type only after a real press on the page, once.
import { existsSync, mkdtempSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { ACME, addTeam, close, launch, newUserData, stopLeftoverApps } from './helpers'

stopLeftoverApps()

type Ev = { ch: string; d: Record<string, unknown> }

test('start, progress and done for a slow file; 취소; 열기 only after a real press, once', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'teamax-downloads-'))
  const app = await launch(newUserData(), { MYCEL_DESKTOP_TEST_DOWNLOADS: dir })
  try {
    // the system's open is caught: nothing opens on this computer during the test
    await app.evaluate(({ shell }) => {
      const g = globalThis as unknown as { opened: string[] }
      g.opened = []
      shell.openPath = async (p: string) => { g.opened.push(p); return '' }
    })
    const page = await addTeam(app, 'acme.localhost:19151', ACME)
    await page.evaluate(() => {
      const w = window as unknown as { mycelDesktop: any; events: Ev[]; openResult: unknown }
      w.events = []
      const dl = w.mycelDesktop.downloads
      dl.onDone((d: Record<string, unknown>) => w.events.push({ ch: 'done', d }))
      dl.onStart((d: Record<string, unknown>) => w.events.push({ ch: 'start', d }))
      dl.onProgress((d: Record<string, unknown>) => w.events.push({ ch: 'progress', d }))
      const link = (id: string, href: string) => {
        const a = document.createElement('a')
        a.id = id
        a.href = href
        a.download = ''
        a.textContent = id
        a.style.display = 'block'
        document.body.append(a)
      }
      link('slow', '/test/slow-file?size=400000&chunks=20&ms=2000&name=report.pdf')
      link('endless', '/test/slow-file?size=4000000&chunks=200&ms=60000&name=big.zip&unknown=1')
      const b = document.createElement('button')
      b.id = 'open'
      b.textContent = 'open'
      b.onclick = () => { w.openResult = null; void dl.open(1).then((r: unknown) => { w.openResult = r }) }
      document.body.append(b)
    })
    const events = () => page.evaluate(() => (window as unknown as { events: Ev[] }).events)

    await page.click('#slow')
    await expect.poll(async () => (await events()).some((e) => e.ch === 'done'), { timeout: 20_000 }).toBe(true)
    const all = await events()
    const start = all.find((e) => e.ch === 'start')!.d
    expect(start).toMatchObject({ id: 1, url: `${ACME}/test/slow-file?size=400000&chunks=20&ms=2000&name=report.pdf`, name: 'report.pdf', direct: true })
    const steps = all.filter((e) => e.ch === 'progress').map((e) => e.d.received as number)
    expect(steps.length).toBeGreaterThan(1)
    expect([...steps].sort((a, b) => a - b)).toEqual(steps)
    expect(all.find((e) => e.ch === 'done')!.d).toEqual({ id: 1, name: 'report.pdf', ok: true, open: true })
    expect(readdirSync(dir)).toContain('report.pdf')

    // 열기 from a script, with no press just before: refused
    await page.waitForTimeout(2200)
    expect(await page.evaluate(() => (window as unknown as { mycelDesktop: any }).mycelDesktop.downloads.open(1))).toBe(false)
    // a real click: opens once; again: refused
    await page.click('#open')
    await expect.poll(() => page.evaluate(() => (window as unknown as { openResult: unknown }).openResult)).toBe(true)
    await page.click('#open')
    await expect.poll(() => page.evaluate(() => (window as unknown as { openResult: unknown }).openResult)).toBe(false)
    expect(await app.evaluate(() => (globalThis as unknown as { opened: string[] }).opened)).toEqual([join(dir, 'report.pdf')])

    // 취소: a long download of an unknown size stops and leaves no file
    await page.click('#endless')
    await expect.poll(async () => (await events()).some((e) => e.ch === 'progress' && e.d.id === 2 && (e.d.received as number) > 0), { timeout: 20_000 }).toBe(true)
    expect((await events()).find((e) => e.ch === 'start' && e.d.id === 2)!.d).toMatchObject({ name: 'big.zip', total: 0, direct: true })
    await page.evaluate(() => (window as unknown as { mycelDesktop: any }).mycelDesktop.downloads.cancel(2))
    await expect.poll(async () => (await events()).some((e) => e.ch === 'progress' && e.d.id === 2 && e.d.cancelled === true), { timeout: 10_000 }).toBe(true)
    expect((await events()).filter((e) => e.ch === 'done' && e.d.id === 2)).toEqual([])
    // the part that arrived goes away a moment after the page hears it: Chromium tells "cancelled" (Electron's done,
    // and so the page) at once and deletes the file after that on its own file thread (a slow Mac runner: still there)
    await expect.poll(() => existsSync(join(dir, 'big.zip')), { timeout: 10_000 }).toBe(false)
  } finally {
    await close(app)
  }
})
