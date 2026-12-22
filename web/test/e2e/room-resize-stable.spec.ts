// A room with a thread and a file preview beside it keeps one layout per window width (lib/roomColumns.ts roomSqueezed,
// yieldingRow; the owner's Windows recording 2026-12-22, docs/AGENTS/plan/20261222-1020-panel-resize-flicker.md): the
// window dragged narrower and wider across the line changes it once each way, at every device scale factor; and with the
// side chat open too, dragging the preview's divider moves the room between 'pair' and 'three' as the page's width says.
import { expect, test, type Page } from '@playwright/test'
import { reset, signIn } from './helpers'
import { ROOM_ID, routeRoom } from './rooms-mock'

test.use({ serviceWorkers: 'block' })

const SORA = { id: 'sora', name: '소라님' }
const OLGA = { id: 'olga', name: 'Olga' }
const id = (n: number) => `019a5f00-0000-7000-8000-0000000003${String(n).padStart(2, '0')}`

async function open(page: Page) {
  await reset(page)
  const origin = new URL(test.info().project.use.baseURL!).origin
  await routeRoom(page, {
    members: [SORA],
    messages: [
      { id: id(1), author: SORA, body: '이번 주 시안 검토 일정 공유드려요.', extra: { thread: { replyCount: 1, lastReplyAt: '2026-11-05T09:03:00.000Z', repliers: [OLGA], newReplies: false } } },
      { id: id(2), author: OLGA, body: `보고서 여기 있어요: ${origin}/files/view?path=marketing%2Fplan.md`, threadRootId: id(1) },
    ],
  })
  await signIn(page)
  await page.goto(`/rooms/${ROOM_ID}/t/${id(1)}`)
  await page.getByTestId('room-thread').getByTestId('app-link-chip').click()
  await expect(page.getByTestId('file-panel')).toContainText('launch')
}

/** the thread's place after a few frames: S, a sheet over the room; C, a column beside it */
const state = (page: Page) => page.evaluate(async () => {
  for (let i = 0; i < 4; i++) await new Promise((r) => requestAnimationFrame(r))
  return document.querySelector('[data-testid="room-thread"]')?.hasAttribute('data-sheet') ? 'S' : 'C'
})

for (const dpr of [1, 1.25, 1.5]) {
  test.describe(`device scale ${dpr}`, () => {
    test.use({ deviceScaleFactor: dpr, viewport: { width: 1500, height: 860 } })
    test(`thread + preview: the window narrower and wider across the line changes the layout once each way (DPR ${dpr})`, async ({ page }) => {
      test.setTimeout(120_000)
      await open(page)
      const up = new Map<number, string>(), down = new Map<number, string>()
      for (let w = 1400; w <= 1520; w += 4) { await page.setViewportSize({ width: w, height: 860 }); up.set(w, await state(page)) }
      for (let w = 1520; w >= 1400; w -= 4) { await page.setViewportSize({ width: w, height: 860 }); down.set(w, await state(page)) }
      const flips = (m: Map<number, string>) => [...m.values()].filter((v, i, a) => i > 0 && v !== a[i - 1]).length
      expect(flips(up)).toBe(1)
      expect(flips(down)).toBe(1)
      expect(up.get(1400)).toBe('S')
      expect(up.get(1520)).toBe('C')
      // a few px narrower than a wide window: still a column (it was a sheet from then on)
      for (const w of [1520, 1500, 1480, 1460]) expect(down.get(w)).toBe('C')
      // the two ways differ only within the hysteresis band at the line
      const differ = [...up.keys()].filter((w) => up.get(w) !== down.get(w))
      expect(differ.every((w) => w >= 1436 && w <= 1452)).toBe(true)
    })
  })
}

test('thread + side chat + preview: dragging the preview narrower makes three columns, wider again two over the room', async ({ page }) => {
  await page.setViewportSize({ width: 1800, height: 900 })
  await open(page)
  await page.getByTestId('room-side-chat-button').click()
  await expect(page.getByTestId('room-side-chat')).toBeVisible()
  const pageEl = page.getByTestId('room-page')
  const drag = async (x: number) => {
    const box = (await page.getByTestId('panel-divider').boundingBox())!
    const y = box.y + box.height / 2
    await page.mouse.move(box.x + box.width / 2, y)
    await page.mouse.down()
    await page.mouse.move(x, y, { steps: 8 })
    await page.mouse.up()
    await expect(page.getByTestId('panel-drag-overlay')).toHaveCount(0)
  }
  const pageWidth = () => pageEl.evaluate((e) => (e as HTMLElement).offsetWidth)
  // a wide preview: the page under 1060 px: the two over the room
  await drag(1800 - 640)
  expect(await pageWidth()).toBeLessThan(1060)
  await expect(pageEl).toHaveAttribute('data-columns', 'pair')
  // the preview at its narrowest: the page past 1060 px: three columns, with no other change to draw again
  await drag(1800 - 200)
  expect(await pageWidth()).toBeGreaterThanOrEqual(1060)
  await expect(pageEl).toHaveAttribute('data-columns', 'three')
  // and back
  await drag(1800 - 700)
  expect(await pageWidth()).toBeLessThan(1060)
  await expect(pageEl).toHaveAttribute('data-columns', 'pair')
})
