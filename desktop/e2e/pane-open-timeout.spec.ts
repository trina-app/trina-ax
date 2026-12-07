// A page that does not open gives up (docs/decisions/20261207-app-browser-open-timeout.md): a site that never answers
// ends the AI's navigate within the wait with a clear error, the browser says the page did not open in place of a
// loading line that spins for ever, and a screenshot there says so instead of drawing a blank page. A page that sends
// half of itself and never ends its body (www.ecredible.co.kr/athn/login.do on 2026-12-07) returns at the wait with
// what arrived, readable. The wait is 30 s in the app; 3 s here (MYCEL_DESKTOP_TEST_OPEN_WAIT_MS).
import { expect, test } from '@playwright/test'
import { ACME, addTeam, answer, call, chrome, close, launch, newTurn, newUserData, paneViews, result, run, SHOP, signIn, stopLeftoverApps, text } from './helpers'

stopLeftoverApps()

const WAIT_MS = 3000

test('a page that never answers or never finishes: the open ends at the wait, the browser says so, the AI gets words', async () => {
  test.setTimeout(120_000)
  const app = await launch(newUserData(), { MYCEL_DESKTOP_TEST_OPEN_WAIT_MS: String(WAIT_MS) })
  try {
    await signIn(await addTeam(app, 'acme.localhost:19151', ACME))
    const c = await chrome(app)

    // a site that accepts the connection and never answers
    newTurn()
    const never = await call(ACME, 'navigate', { url: `${SHOP}/never` })
    await answer(app, '이번만 허용', 'site')
    const started = Date.now()
    const r = await result(ACME, never.callId)
    expect(Date.now() - started).toBeLessThan(WAIT_MS + 10_000)
    expect(r.result.ok).toBe(false)
    expect(text(r)).toContain('The page did not open')
    expect(text(r)).toContain('/never')
    // the browser: the "did not open" line, no loading line
    await expect(c.getByTestId('pane-failed')).toBeVisible()
    await expect(c.getByTestId('pane-failed')).toContainText('페이지를 열지 못했어요')
    await expect(c.getByTestId('pane-failed')).toContainText('shop.test')
    await expect(c.getByTestId('pane-loading')).toHaveCount(0)
    expect((await paneViews(app)).tab?.visible ?? false).toBe(false)

    // a screenshot there: words, not a blank page drawn over the line
    const shot = await run(ACME, 'computer', { action: 'screenshot' })
    expect(shot.result.ok).toBe(false)
    expect(text(shot)).toContain('Nothing is on screen')
    await expect(c.getByTestId('pane-failed')).toBeVisible()

    // half a page whose body never ends: returned at the wait with what arrived, readable, the line gone
    const stall = await run(ACME, 'navigate', { url: `${SHOP}/stall` })
    expect(stall.result.ok).toBe(true)
    expect(text(stall)).toContain('had not finished loading')
    await expect(c.getByTestId('pane-failed')).toHaveCount(0)
    await expect(c.getByTestId('pane-loading')).toHaveCount(0)
    await expect.poll(async () => (await paneViews(app)).tab?.visible).toBe(true)
    const read = await run(ACME, 'get_page_text', {})
    expect(read.result.ok).toBe(true)
    expect(text(read)).toContain('Half a page')
  } finally {
    await close(app)
  }
})
