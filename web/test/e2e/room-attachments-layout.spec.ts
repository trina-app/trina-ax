// A room message's attachments in a tidy, Slack-like layout (components/rooms/RoomMessages.tsx Files and FileChip;
// docs/decisions/20261201-room-attachments-layout.md): one column on the message text's left edge; pictures first (one
// picture: one bounded preview; two or more: the even gallery), then every other file as a card of one fixed width, one
// under another, each group in the order the files were attached; a card shows its icon, its name on one line (cut at
// the same width on every card, the whole name in the tooltip) and a muted "PDF · 1.2 MB"; no folder text and no
// download icon until it is hovered or focused. At 1440 and 390, light and dark.
// SHOTS_DIR=<folder>: the screenshots go there.
import fs from 'node:fs'
import path from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { reset, signIn } from './helpers'
import { ROOM_ID, routeRoom } from './rooms-mock'

test.use({ serviceWorkers: 'block' })

const BEN = { id: 'ben', name: '벤' }
const id = (n: number) => `019a5f00-0000-7000-8000-${String(n).padStart(12, '0')}`
const PNG = fs.readFileSync(path.resolve(import.meta.dirname, '../../public/icons/icon-192.png'))
const pdf = (n: number, name: string, size = 120_000) => ({ id: id(n), name, size, mime: 'application/pdf', kind: 'pdf', thumb: false })
const pic = (n: number, name: string, width = 1600, height = 1200) => ({ id: id(n), name, size: 240_000, mime: 'image/png', kind: 'image', thumb: true, width, height })
const LONG = '2026년 4분기 영업 실적 보고서 최종본 (경영지원팀 검토 반영, 대표이사 결재용) v3.pdf'

/** One message per case: a picture, three pictures, files only, mixed (PDF, PDF, picture, PDF), long names. */
async function openRoom(page: Page) {
  await reset(page)
  await signIn(page)
  await routeRoom(page, {
    members: [BEN],
    messages: [
      { id: id(1), author: BEN, body: '사진 한 장', extra: { files: [pic(101, 'one.png')] } },
      { id: id(2), author: BEN, body: '사진 세 장', extra: { files: [pic(201, 'a.png'), pic(202, 'b.png', 900, 1600), pic(203, 'c.png')] } },
      { id: id(3), author: BEN, body: '파일만', extra: { files: [pdf(301, 'leads-1.pdf'), pdf(302, 'quote.xlsx'), pdf(303, 'notes.zip', 9_000_000)] } },
      { id: id(4), author: BEN, body: '섞어서 보내요', extra: { files: [pdf(401, 'first.pdf'), pdf(402, 'second.pdf', 2_400_000), pic(403, 'photo.png'), pdf(404, 'third.pdf')] } },
      { id: id(5), author: BEN, body: '긴 이름', extra: { files: [pdf(501, LONG), pdf(502, 'short.pdf')] } },
    ],
  })
  await page.route(/\/api\/rooms\/[^/]+\/files\/[^/?]+/, (route) => route.fulfill({ status: 200, contentType: 'image/png', body: PNG }))
  await page.goto(`/rooms/${ROOM_ID}`)
  await expect(page.getByTestId('room-message')).toHaveCount(5)
}

const msg = (page: Page, text: string) => page.getByTestId('room-message').filter({ hasText: text })
const box = async (l: Locator) => (await l.boundingBox())!
/** the left edge of the message's words */
const textLeft = (m: Locator) => m.locator('[data-testid="room-files"]').evaluate((el) => {
  const words = el.parentElement!.querySelector('p, .markdown, [class*="leading-reading"]') as HTMLElement | null
  return (words ?? el.parentElement!).getBoundingClientRect().left
})

for (const vp of [{ name: '1440', width: 1440, height: 900, phone: false }, { name: '390', width: 390, height: 844, phone: true }]) {
  test.describe(`at ${vp.name}`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height }, ...(vp.phone ? { hasTouch: true, isMobile: true } : {}) })

    test('pictures first, files as even cards in attach order, on the text\'s left edge', async ({ page }) => {
      test.setTimeout(120_000)
      await openRoom(page)
      // one picture: one bounded preview, no gallery, no card
      const one = msg(page, '사진 한 장')
      await expect(one.getByTestId('room-gallery')).toHaveCount(0)
      await expect(one.getByTestId('room-image')).toHaveCount(1)
      await expect(one.getByTestId('room-file')).toHaveCount(0)
      const p1 = await box(one.getByTestId('room-image'))
      expect(p1.width).toBeLessThanOrEqual(322)
      expect(p1.height).toBeLessThanOrEqual(242)
      // several pictures: the gallery, in order
      const three = msg(page, '사진 세 장')
      await expect(three.getByTestId('room-gallery')).toHaveAttribute('data-count', '3')
      await expect(three.getByTestId('room-image')).toHaveCount(3)
      expect(await three.getByTestId('room-image').evaluateAll((els) => els.map((e) => e.getAttribute('data-file-name')))).toEqual(['a.png', 'b.png', 'c.png'])

      for (const [text, names] of [['파일만', ['leads-1.pdf', 'quote.xlsx', 'notes.zip']], ['섞어서 보내요', ['first.pdf', 'second.pdf', 'third.pdf']], ['긴 이름', [LONG, 'short.pdf']]] as const) {
        const m = msg(page, text)
        const cards = m.getByTestId('room-file')
        // attach order
        expect(await cards.evaluateAll((els) => els.map((e) => e.getAttribute('data-file-name')))).toEqual([...names])
        const boxes = await Promise.all((await cards.all()).map(box))
        // one width for every card, stacked one under another with even gaps, all on one left edge
        expect(new Set(boxes.map((b) => Math.round(b.width))).size).toBe(1)
        expect(new Set(boxes.map((b) => Math.round(b.x))).size).toBe(1)
        expect(Math.round(boxes[0]!.width)).toBe(Math.min(300, Math.round(await m.getByTestId('room-files').evaluate((e) => e.getBoundingClientRect().width))))
        for (let i = 1; i < boxes.length; i++) expect(Math.round(boxes[i]!.y - (boxes[i - 1]!.y + boxes[i - 1]!.height))).toBe(6)
        // the message text's left edge
        expect(Math.abs(boxes[0]!.x - (await textLeft(m)))).toBeLessThanOrEqual(1)
        // inside the screen
        expect(boxes[0]!.x + boxes[0]!.width).toBeLessThanOrEqual(vp.width)
      }

      // mixed: the picture first (one preview above the cards, never beside one), then the files in order
      const mixed = msg(page, '섞어서 보내요')
      const photo = await box(mixed.getByTestId('room-image'))
      const firstBox = await box(mixed.getByTestId('room-file').first())
      expect(photo.y + photo.height).toBeLessThanOrEqual(firstBox.y)
      expect(Math.abs(photo.x - firstBox.x)).toBeLessThanOrEqual(1)
      // its second line: type and size; no folder text, no visible buttons until hover
      await expect(mixed.getByTestId('room-file-meta').first()).toHaveText(/^PDF · /)
      await expect(mixed.getByTestId('room-file').first()).not.toContainText('›')

      // a long name is cut at the card's width, the whole name in the tooltip
      const long = msg(page, '긴 이름').getByTestId('room-file').first()
      const cut = await long.getByTestId('room-file-name').evaluate((e) => e.scrollWidth > e.clientWidth)
      expect(cut).toBe(true)
      if (!vp.phone) {
        await long.getByTestId('room-file-open').hover()
        await expect(page.getByRole('tooltip')).toHaveText(LONG)
      }

      // the actions: quiet until the card is hovered or focused (computer), kept for a screen reader on a phone
      const actions = mixed.getByTestId('room-file').first().getByTestId('room-file-actions')
      const firstCard = mixed.getByTestId('room-file').first()
      if (vp.phone) {
        const a = await box(actions)
        expect(a.width).toBeLessThanOrEqual(1)
        // a hardware keyboard (an iPad's) that reaches them sees them, in the card's row, and the card keeps its width
        const w0 = (await box(firstCard)).width
        await mixed.getByTestId('room-file-download').first().focus()
        const shown = await box(actions)
        expect(shown.width).toBeGreaterThan(20)
        await expect(actions).toHaveCSS('opacity', '1')
        expect(shown.x + shown.width).toBeLessThanOrEqual((await box(firstCard)).x + w0)
        expect((await box(firstCard)).width).toBe(w0)
        if (process.env.SHOTS_DIR) await firstCard.screenshot({ path: path.join(process.env.SHOTS_DIR, `attach-card-keyboard-${vp.name}.png`) })
        await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
      } else {
        await page.mouse.move(0, 0)
        await expect(actions).toHaveCSS('opacity', '0')
        await firstCard.hover()
        await expect(actions).toHaveCSS('opacity', '1')
        // the words give way: the name and its line end before the actions, never under them
        const a = await box(actions)
        for (const t of ['room-file-name', 'room-file-meta']) {
          const b = await box(firstCard.getByTestId(t))
          expect(b.x + b.width).toBeLessThanOrEqual(a.x)
        }
        // so does a long name: cut before the actions
        const longCard = msg(page, '긴 이름').getByTestId('room-file').first()
        await longCard.hover()
        const la = await box(longCard.getByTestId('room-file-actions'))
        const ln = await box(longCard.getByTestId('room-file-name'))
        expect(ln.x + ln.width).toBeLessThanOrEqual(la.x)
        await firstCard.hover()
        await page.mouse.move(0, 0)
        // reachable by Tab: focus inside the card shows them
        await mixed.getByTestId('room-file-open').first().focus()
        await page.keyboard.press('Tab')
        expect(await actions.evaluate((e) => e.contains(document.activeElement))).toBe(true)
        await expect(actions).toHaveCSS('opacity', '1')
      }
      await expect(mixed.getByTestId('room-file-download').first()).toHaveAccessibleName('first.pdf 다운로드')

      const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()
      expect(r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([])

      const shots = process.env.SHOTS_DIR
      if (shots) {
        fs.mkdirSync(shots, { recursive: true })
        await page.mouse.move(0, 0)
        await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
        for (const scheme of ['light', 'dark'] as const) {
          await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' })
          for (const [key, text] of [['one', '사진 한 장'], ['three', '사진 세 장'], ['files', '파일만'], ['mixed', '섞어서 보내요'], ['long', '긴 이름']] as const) {
            const m = msg(page, text)
            await m.scrollIntoViewIfNeeded()
            await m.screenshot({ path: path.join(shots, `attach-${key}-${vp.name}-${scheme}.png`) })
          }
          if (!vp.phone) {
            await mixed.getByTestId('room-file').first().hover()
            await mixed.screenshot({ path: path.join(shots, `attach-mixed-hover-${vp.name}-${scheme}.png`) })
            await page.mouse.move(0, 0)
          }
        }
      }
    })
  })
}
