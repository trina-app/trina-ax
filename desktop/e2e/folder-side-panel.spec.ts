// The folder panel floats at the top right of the chat (docs/decisions/20261209-folder-panel-floating.md), as T3 Code's
// thread details card: the chip opens it in its own view, 280 px wide, 12 px from the right edge and under the chat's
// header, as tall as its content; the team page keeps the whole window. This computer, Git (the linked folder's branch,
// Changes +N −N, the changed files), Running. A narrow column: the same card, above the composer; it closes when the
// keyboard leaves it (T3's popover). Pictures (dark, wide and narrow) go to MYCEL_E2E_SHOTS_DIR (default
// .work/shots/folder-side-panel).
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { ACME, bindWindow, close, launch, newUserData, signIn, stopLeftoverApps, teamPage, uuid7, view, windowShot } from './helpers'

stopLeftoverApps()
test.skip(process.platform === 'win32', 'the e2e shell is /bin/sh')

const TEAM = 'a1b2c3d4e5f60718'
const PROJECT = '0193c0de-0000-7000-8000-00000000d3e0'
const OUT = join(process.env.MYCEL_E2E_SHOTS_DIR || join(import.meta.dirname, '.work', 'shots'), 'folder-side-panel')
const panelView = (app: ElectronApplication) => view(app, (u) => u.endsWith('/folder-panel.html'))
const fake = (path: string, body: unknown) => fetch(`http://127.0.0.1:19151${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json())
const g = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, stdio: 'pipe' })

/** the window's views by page: the team page's and the panel's boxes, and the window's content size */
const boxes = (app: ElectronApplication) => app.evaluate(({ BaseWindow }) => {
  const w = BaseWindow.getAllWindows().find((x) => x.contentView.children.length > 0)!
  const [width, height] = w.getContentSize()
  const of = (m: (u: string) => boolean) => {
    const v = (w.contentView.children as (Electron.View & { webContents?: Electron.WebContents })[]).find((c) => c.webContents && !c.webContents.isDestroyed() && m(c.webContents.getURL()))
    return v ? v.getBounds() : null
  }
  return { width, height, page: of((u) => u.startsWith('http://')), panel: of((u) => u.endsWith('/folder-panel.html')) }
})
const setSize = (app: ElectronApplication, w: number, h: number) => app.evaluate(({ BaseWindow }, [ww, hh]) => { BaseWindow.getAllWindows().find((x) => x.contentView.children.length > 0)!.setContentSize(ww, hh) }, [w, h] as [number, number])

/** A chat-like page for the pictures (the fake team page has none): a header with the folder chip, a long answer that
 * runs to the right edge, the composer. Its right edge shows where the page's view ends. */
async function chatPage(page: Page, dark: boolean) {
  await page.evaluate((d) => {
    const ink = d ? '#f6f2ea' : '#14110f', muted = d ? '#b3aaa0' : '#514b45', line = d ? '#2c2723' : '#e9e3d8', panel = d ? '#171412' : '#ffffff'
    document.documentElement.style.background = d ? '#0e0c0b' : '#fcfbf8'
    document.body.innerHTML = `<div id="shot" style="position:fixed;inset:0;font:14px/1.6 -apple-system,system-ui,sans-serif;color:${ink};display:flex;flex-direction:column">
      <header style="display:flex;align-items:center;gap:12px;height:48px;padding:0 20px;border-bottom:1px solid ${line}">
        <b>Landing page copy</b><span style="flex:1"></span>
        <span style="padding:4px 8px;border-radius:6px;background:${line};color:${ink};font-size:12px">▣ trina-local-claude-test</span></header>
      <main style="flex:1;overflow:hidden;padding:24px 20px">
        <p style="margin:0 0 12px;color:${muted}">You</p><p style="margin:0 0 20px">Update the hero section and tell me which files you changed.</p>
        <p style="margin:0 0 12px;color:${muted}">Assistant</p>
        <p style="margin:0 0 12px">I updated the hero heading and the call to action in index.html, moved the colours into styles.css and removed the old banner image that nothing used any more. The page now loads one stylesheet instead of two, and the heading reads the same on a phone and on a wide screen. This line runs to the right edge of the page so the picture shows where the page ends.</p>
        <p style="margin:0">Next I can add the pricing table you mentioned, or check the page in the browser first.</p></main>
      <footer style="padding:12px 20px 20px"><div style="height:72px;border:1px solid ${line};border-radius:14px;background:${panel}"></div></footer></div>`
  }, dark)
}

test('the chip floats the folder panel at the top right; the page keeps its width; the card is as tall as its content', async () => {
  test.setTimeout(120_000)
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'teamax-side-')))
  const folder = join(base, 'trina-local-claude-test')
  mkdirSync(folder)
  writeFileSync(join(folder, 'index.html'), '<h1>Old</h1>\n<p>x</p>\n')
  writeFileSync(join(folder, 'old-banner.txt'), 'banner\n')
  g(folder, 'init', '-q', '-b', 'main')
  g(folder, 'add', '.')
  g(folder, 'commit', '-q', '-m', 'first')
  g(folder, 'checkout', '-q', '-b', 'hero-copy')
  writeFileSync(join(folder, 'index.html'), '<h1>New hero</h1>\n<p>x</p>\n<a>Start</a>\n')
  writeFileSync(join(folder, 'styles.css'), 'h1 { color: red }\n')
  rmSync(join(folder, 'old-banner.txt'))
  const userData = newUserData('en')
  writeFileSync(join(userData, 'teams.json'), JSON.stringify({ version: 1, lastTeamId: TEAM, teams: [{ id: TEAM, origin: ACME, label: 'acme', addedAt: new Date().toISOString(), lastOpenedAt: null, direct: null }] }))
  writeFileSync(join(userData, 'terminal.json'), JSON.stringify({ v: 3, projects: { [`${TEAM}/${PROJECT}`]: folder }, rules: {} }))
  const app = await launch(userData, { MYCEL_DESKTOP_TEST_SHELL: '/bin/sh' })
  try {
    const page = await signIn(await bindWindow(await teamPage(app, ACME), ACME))
    await setSize(app, 1440, 900)
    const chat = uuid7()
    await fake('/test/project-chat', { id: chat })
    await page.evaluate((id) => history.pushState(null, '', `/c/${id}`), chat)
    await expect.poll(() => page.evaluate(() => (window as any).mycelDesktop.terminalChat.chip().then((c: { name: string | null }) => c.name))).toBe('trina-local-claude-test')
    // closed: the page has the whole window
    expect((await boxes(app)).page?.width).toBe(1440)
    await page.evaluate(() => { (window as any).chips = []; (window as any).mycelDesktop.terminalChat.onChip((c: unknown) => (window as any).chips.push(c)) })

    await page.evaluate(() => (window as any).mycelDesktop.terminalChat.openFolder({ x: 1200, y: 10, width: 160, height: 28 }))
    const side = await panelView(app)
    await expect(side.getByTestId('term-panel')).toBeVisible()
    // floating: 280 px, 12 px from the right edge and 12 px under the chip's bottom; the page keeps the whole window
    await expect.poll(async () => (await boxes(app)).panel?.x).toBe(1440 - 12 - 280)
    const b = await boxes(app)
    expect(b.page!.width).toBe(1440)
    expect(b.panel!.width).toBe(280)
    expect(b.panel!.y).toBe(b.page!.y + 10 + 28 + 12)
    // as tall as its content (its card fills its view; not the window's full height)
    await expect.poll(async () => {
      const card = await side.getByTestId('term-panel').boundingBox()
      const v = (await boxes(app)).panel!
      return card && Math.abs(card.height - v.height) <= 1 && v.height < b.height - v.y - 12
    }).toBe(true)
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(1440)
    // the chip shows it is open
    await expect.poll(() => page.evaluate(() => (window as any).chips.at(-1)?.open)).toBe(true)
    // no scrim
    await expect(side.getByTestId('term-panel-scrim')).toHaveCount(0)

    // This computer: the computer, the folder, its path as a title, Open in Finder, Change, Unlink
    await expect(side.getByTestId('term-computer')).toBeVisible()
    await expect(side.getByTestId('term-folder')).toHaveAttribute('title', folder)
    await expect(side.getByTestId('term-folder-reveal')).toBeVisible()
    await expect(side.getByTestId('term-folder-change')).toHaveText('Change')
    await expect(side.getByTestId('term-folder-unlink')).toBeVisible()
    // Git: the branch, Changes +N −N against HEAD, the changed files with their kind
    await expect(side.getByTestId('term-git-branch')).toContainText('hero-copy')
    await expect(side.getByTestId('term-git-changes')).toContainText('Changes')
    await expect(side.getByTestId('term-git-changes')).toContainText('+2')
    await expect(side.getByTestId('term-git-changes')).toContainText('−2')
    await expect(side.getByTestId('term-git-file')).toHaveCount(3)
    await expect(side.locator('[data-testid="term-git-file"][data-kind="D"]')).toContainText('old-banner.txt')
    await expect(side.locator('[data-testid="term-git-file"][data-kind="??"]')).toContainText('styles.css')
    // nothing runs: no Running section in a chat's panel (the owner, 12-09)
    await expect(side.getByTestId('term-running-section')).toHaveCount(0)
    await expect(side.getByTestId('term-folder-what')).toHaveCount(0)

    // pictures: dark, wide and narrow
    mkdirSync(OUT, { recursive: true })
    await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'dark' })
    for (const p of app.windows()) if (p.url().startsWith('mycel-ui:')) await p.emulateMedia({ colorScheme: 'dark' })
    await chatPage(page, true)
    // (the panel's buttons are drawn off for their first moment after a move: the picture waits it out)
    await page.waitForTimeout(1300)
    await windowShot(app, join(OUT, 'after-dark-wide.png'))

    // a narrow column: the same card at the top right; the page keeps its width
    await setSize(app, 900, 760)
    await expect.poll(async () => (await boxes(app)).panel?.x).toBe(900 - 12 - 280)
    expect((await boxes(app)).page?.width).toBe(900)
    // its bottom stays above the composer's band (the card scrolls instead)
    const nb = (await boxes(app)).panel!
    expect(nb.y + nb.height).toBeLessThanOrEqual(760 - 150 - 12)
    await page.waitForTimeout(1300)
    await windowShot(app, join(OUT, 'after-dark-narrow.png'))
    // Escape closes it
    await side.getByTestId('term-panel').focus().catch(() => {})
    await side.keyboard.press('Escape')
    await expect.poll(async () => (await boxes(app)).panel).toBeNull()

    // wide again, opened and closed by the chip (a toggle)
    await setSize(app, 1440, 900)
    await page.evaluate(() => (window as any).mycelDesktop.terminalChat.openFolder({ x: 1200, y: 10, width: 160, height: 28 }))
    await expect.poll(async () => (await boxes(app)).panel?.x).toBe(1440 - 12 - 280)
    // off a chat (Home) it waits hidden; back in the chat it is there again
    await page.evaluate(() => history.pushState(null, '', '/'))
    await expect.poll(async () => (await boxes(app)).panel).toBeNull()
    await page.evaluate((id) => history.pushState(null, '', `/c/${id}`), chat)
    await expect.poll(async () => (await boxes(app)).panel?.x).toBe(1440 - 12 - 280)
    // ✕ closes it
    await side.getByTestId('term-panel-close').click()
    await expect.poll(async () => (await boxes(app)).panel).toBeNull()
    await page.evaluate(() => (window as any).mycelDesktop.terminalChat.openFolder({ x: 1200, y: 10, width: 160, height: 28 }))
    await expect.poll(async () => (await boxes(app)).panel?.x).toBe(1440 - 12 - 280)
    // the chip again closes it (a toggle)
    await page.evaluate(() => (window as any).mycelDesktop.terminalChat.openFolder({ x: 1200, y: 10, width: 160, height: 28 }))
    await expect.poll(async () => (await boxes(app)).panel).toBeNull()
    await expect.poll(() => page.evaluate(() => (window as any).chips.at(-1)?.open)).toBeUndefined()
  } finally {
    await close(app)
    rmSync(base, { recursive: true, force: true })
  }
})
