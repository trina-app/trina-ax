// Sharing into the phone app from another app's share sheet (share-in-v1, docs/decisions/20261130-share-into-trina.md):
// the app keeps what came and the signed-in page shows the share sheet (components/ShareInSheet.tsx): "Ask Trina" puts
// the files and the text in the new-chat box (nothing is sent by itself); one tap on a conversation sends it the files
// and the shared text (no note to add first), then the app opens that conversation at the message just sent (no toast;
// docs/decisions/20261215-share-in-open-chat.md). Playwright cannot drive the phone's share sheet, so a fake app answers the bridge
// the way mobile/src/share-in.ts does. The app's own half is in tests/unit/mobile-share-in.test.ts.
import fs from 'node:fs'
import path from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { translate } from '../../src/i18n'
import { OWNER, reset, signIn } from './helpers'
import { signOut } from './nav'
import { routeRooms } from './rooms-mock'
import type { MobileConfig, MobileMessage, MobileReply } from '../../../mobile/src/protocol'

const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 12; SM-N971N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 TrinaAX-Mobile/1.0.15'
const PNG = fs.readFileSync(path.resolve(import.meta.dirname, '../../public/icons/icon-192.png'))
const PDF = Buffer.from('%PDF-1.4\n% a small test file\n')
const SHOTS = process.env.SHOTS_DIR
const DESIGN = '019a5f00-0000-7000-8000-00000000b001', BEN_DM = '019a5f00-0000-7000-8000-00000000b002'

test.use({ serviceWorkers: 'block', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, userAgent: ANDROID_UA })

type Shared = { name: string; mime: string; b64: string }
type Win = { mycelMobile: MobileConfig; ReactNativeWebView: { postMessage(raw: string): void }; mobileMessages: MobileMessage[]; share: { files: Shared[]; text?: string; tooBig: string[]; id: string } | null }

/** The app's bridge: it offers share-in-v1 (unless `older`) and holds `share` until the page says done. */
async function app(page: Page, share: { files: { name: string; mime: string; bytes: Buffer }[]; text?: string; tooBig?: string[] } | null, o: { older?: boolean } = {}) {
  await page.addInitScript(({ share, older }) => {
    const w = window as unknown as Win
    w.mycelMobile = { protocol: 1, appVersion: '1.0.15', platform: 'android', generation: 1, nonce: 'a'.repeat(64), capabilities: ['file-share-v1', 'external-oauth-v1', 'change-team-v1', ...(older ? [] : ['share-in-v1'])] }
    w.mobileMessages = []
    // the app keeps its share across page loads (a sign-in), as mobile/src/share-in.ts does
    const kept = sessionStorage.getItem('fake-share')
    w.share = kept !== null ? JSON.parse(kept) : share ? { files: share.files, text: share.text, tooBig: share.tooBig ?? [], id: 'share-1-test' } : null
    const keep = () => sessionStorage.setItem('fake-share', JSON.stringify(w.share))
    keep()
    w.ReactNativeWebView = { postMessage(raw) {
      const m = JSON.parse(raw) as MobileMessage
      w.mobileMessages.push(m)
      const reply: MobileReply = { v: 1, type: 'mobile-result', id: m.id, nonce: m.nonce, generation: m.generation, for: m.type, ok: true, ...('seq' in m ? { seq: m.seq } : {}) }
      if (m.type === 'session-reset') { w.mycelMobile = { ...w.mycelMobile, generation: m.generation + 1 }; reply.nextGeneration = m.generation + 1 }
      if (m.type === 'share-take') {
        reply.files = (w.share?.files ?? []).map((f) => ({ name: f.name, mime: f.mime, size: atob(f.b64).length }))
        reply.tooBig = w.share?.tooBig ?? []
        if (w.share?.text) reply.text = w.share.text
        if (w.share) reply.shareId = w.share.id
      }
      if (m.type === 'share-chunk') reply.b64 = btoa(atob(w.share!.files[m.index]!.b64).slice(m.offset, m.offset + 1024 * 1024))
      if (m.type === 'share-done' && w.share?.id === m.shareId) { w.share = null; keep() }
      setTimeout(() => window.dispatchEvent(new CustomEvent('mycel:mobile', { detail: reply })), 0)
    } }
  }, { share: share ? { ...share, files: share.files.map((f) => ({ name: f.name, mime: f.mime, b64: f.bytes.toString('base64') })) } : null, older: !!o.older })
}
const heard = (page: Page) => page.evaluate(() => (window as unknown as Win).mobileMessages.filter((m) => m.type.startsWith('share-')))
const rooms = (page: Page) => routeRooms(page, [
  { id: DESIGN, kind: 'group', name: '디자인 리뷰', peers: [{ id: 'ben', name: '벤' }, { id: 'mina', name: '미나' }], ago: 5, last: '시안 올렸어요' },
  { id: BEN_DM, kind: 'dm', name: null, peers: [{ id: 'ben', name: '벤' }], ago: 30, last: '네 좋아요' },
])

test('Ask Trina: the shared photo and file land in the new-chat box with the text; nothing is sent; the app deletes its copies', async ({ page }) => {
  await reset(page)
  await app(page, { files: [{ name: 'IMG_0001.png', mime: 'image/png', bytes: PNG }, { name: 'Quote.pdf', mime: 'application/pdf', bytes: PDF }], text: 'https://example.com/offer' })
  await rooms(page)
  await signIn(page)
  const sheet = page.getByRole('dialog', { name: translate('ko', 'shareIn.title') })
  await expect(sheet).toBeVisible()
  await expect(sheet.getByTestId('share-in-what').getByRole('img')).toHaveCount(1)
  await expect(sheet.getByTestId('share-in-what')).toContainText('Quote.pdf')
  // the conversations under "Ask", recent first; no note field and no Send button (a tap on one sends): the shared text
  // shows with what came, and the search does not take the focus (no keyboard over the list)
  await expect(sheet.getByTestId('share-in-room')).toHaveCount(2)
  await expect(sheet.getByTestId('share-in-text')).toHaveText('https://example.com/offer')
  await expect(sheet.getByTestId('share-in-note')).toHaveCount(0)
  await expect(sheet.getByTestId('share-in-send')).toHaveCount(0)
  await expect(sheet.getByTestId('share-in-search')).not.toBeFocused()
  await sheet.getByTestId('share-in-ask').click()
  await expect(sheet).toHaveCount(0)
  const chips = page.getByTestId('attachment-chip')
  await expect(chips).toHaveCount(2)
  for (const i of [0, 1]) await expect(chips.nth(i)).toHaveAttribute('data-status', 'done')
  await expect(page.getByTestId('composer-input')).toHaveValue('https://example.com/offer')
  const said = await heard(page)
  expect(said.map((m) => (m.type === 'share-chunk' ? `${m.index}@${m.offset}` : m.type))).toEqual(['share-take', '0@0', '1@0', 'share-done'])
  expect(said.at(-1)).toMatchObject({ shareId: 'share-1-test' })
  // nothing was sent: the box still holds it
  await expect(page.getByTestId('user-message')).toHaveCount(0)
  // a reload shows nothing again: the app no longer holds it
  await page.reload()
  await expect(page.getByTestId('composer-input')).toBeVisible()
  await page.waitForTimeout(300)
  await expect(page.getByRole('dialog', { name: translate('ko', 'shareIn.title') })).toHaveCount(0)
})

test('to a conversation: one tap uploads the file as the room file, posts it with the shared text and opens that conversation at it', async ({ page }) => {
  await reset(page)
  await app(page, { files: [{ name: 'IMG_0001.png', mime: 'image/png', bytes: PNG }], text: '이거 보세요' })
  await rooms(page)
  const uploads: string[] = [], posted: { body: string; fileIds: string[] }[] = []
  await page.route(`**/api/rooms/${DESIGN}/files`, (r) => {
    uploads.push(r.request().postDataBuffer()?.toString('latin1') ?? '')
    return r.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ id: '019a5f00-0000-7000-8000-000000000701', name: 'IMG_0001.png', size: PNG.length, mime: 'image/png', kind: 'image', thumb: false }) })
  })
  // the room's messages, with the one sent once it is (the room opens right after the send: its read may come after)
  const made: Record<string, unknown>[] = []
  await page.route(`**/api/rooms/${DESIGN}/messages*`, (r) => {
    if (r.request().method() === 'GET') return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items: [{ id: '019a5f00-0000-7000-8000-000000000800', roomId: DESIGN, seq: 3, authorKind: 'user', author: { id: 'ben', name: '벤' }, askedBy: null, visibility: 'room', body: '시안 올렸어요', replyTo: null, mentions: [], files: [], createdAt: '2026-11-07T08:55:00.000Z', editedAt: null, deletedAt: null }, ...made], nextCursor: null }) })
    if (r.request().method() !== 'POST') return r.fallback()
    const b = r.request().postDataJSON() as { body: string; fileIds: string[]; clientMessageId: string }
    posted.push(b)
    const m = { id: '019a5f00-0000-7000-8000-000000000801', roomId: DESIGN, seq: 4, authorKind: 'user', author: { id: 'olga', name: 'Olga' }, askedBy: null, visibility: 'room', body: b.body, replyTo: null, mentions: [], files: [], createdAt: new Date().toISOString(), editedAt: null, deletedAt: null, clientMessageId: b.clientMessageId }
    made.push(m)
    return r.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(m) })
  })
  await signIn(page)
  const sheet = page.getByRole('dialog', { name: translate('ko', 'shareIn.title') })
  await expect(sheet).toBeVisible()
  // search finds the 1:1 by the person's name; "Ask" stays only while the words fit it
  await sheet.getByTestId('share-in-search').fill('벤')
  await expect(sheet.getByTestId('share-in-room')).toHaveCount(2)
  await expect(sheet.getByTestId('share-in-ask')).toHaveCount(0)
  await sheet.getByTestId('share-in-search').fill('')
  await expect(sheet.getByTestId('share-in-text')).toHaveText('이거 보세요')
  await expect(sheet.getByTestId('share-in-note')).toHaveCount(0)
  await sheet.locator(`[data-room-id="${DESIGN}"]`).click()
  await expect(sheet).toHaveCount(0)
  // straight to that conversation, with the message just sent in sight; no toast with Open (owner, 2026-12-15)
  await expect(page).toHaveURL(new RegExp(`/rooms/${DESIGN}$`))
  await expect(page.getByTestId('room-scroller').getByText('이거 보세요')).toBeInViewport()
  await expect(page.getByTestId('toast')).toHaveCount(0)
  await expect.poll(() => posted.length).toBe(1)
  expect(posted[0]!.body).toBe('이거 보세요')
  expect(posted[0]!.fileIds).toEqual(['019a5f00-0000-7000-8000-000000000701'])
  expect(uploads).toHaveLength(1)
  expect(uploads[0]).toContain('filename="IMG_0001.png"')
  expect((await heard(page)).at(-1)).toMatchObject({ type: 'share-done', shareId: 'share-1-test' })
})

test('many conversations and several pictures: what came stays in sight on a phone; one tap sends every picture, no text, and a failed upload keeps the sheet', async ({ page }) => {
  await reset(page)
  await app(page, { files: [{ name: 'IMG_0001.png', mime: 'image/png', bytes: PNG }, { name: 'IMG_0002.png', mime: 'image/png', bytes: PNG }, { name: 'Quote.pdf', mime: 'application/pdf', bytes: PDF }] })
  await routeRooms(page, Array.from({ length: 24 }, (_, i) => ({ id: `019a5f00-0000-7000-8000-00000000c${String(i).padStart(3, '0')}`, kind: 'group' as const, name: `방 ${i + 1}`, peers: [{ id: 'ben', name: '벤' }], ago: i + 1, last: '...' })))
  const target = '019a5f00-0000-7000-8000-00000000c000'
  let n = 0, fail = true
  const posted: { body: string; fileIds: string[] }[] = []
  await page.route(`**/api/rooms/${target}/files`, (r) => {
    // the first try fails on the second file: the sheet stays, and the next tap does not upload the first again
    if (fail && n === 1) { fail = false; return r.fulfill({ status: 422, contentType: 'application/json', body: JSON.stringify({ error: { code: 'validation', message: 'refused' } }) }) }
    const id = `019a5f00-0000-7000-8000-00000000070${++n}`
    return r.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ id, name: `f${n}`, size: 10, mime: 'image/png', kind: 'image', thumb: false }) })
  })
  await page.route(`**/api/rooms/${target}/messages`, (r) => {
    if (r.request().method() !== 'POST') return r.fallback()
    const b = r.request().postDataJSON() as { body: string; fileIds: string[]; clientMessageId: string }
    posted.push(b)
    return r.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ id: '019a5f00-0000-7000-8000-000000000802', roomId: target, seq: 4, authorKind: 'user', author: { id: 'olga', name: 'Olga' }, askedBy: null, visibility: 'room', body: b.body, replyTo: null, mentions: [], files: [], createdAt: new Date().toISOString(), editedAt: null, deletedAt: null, clientMessageId: b.clientMessageId }) })
  })
  await signIn(page)
  const sheet = page.getByRole('dialog', { name: translate('ko', 'shareIn.title') })
  await expect(sheet.getByTestId('share-in-room')).toHaveCount(24)
  // the focus starts on what came, so the list is not scrolled over the pictures (they were out of sight on a phone)
  await expect(sheet.getByTestId('share-in-head')).toBeFocused()
  await expect(sheet.getByTestId('share-in-what').getByRole('img').first()).toBeInViewport()
  await expect(sheet.getByTestId('share-in-what')).toContainText('Quote.pdf')
  await sheet.locator(`[data-room-id="${target}"]`).click()
  await expect(page.getByTestId('toast').first()).toBeVisible()
  await expect(sheet).toBeVisible()
  expect(posted).toHaveLength(0)
  await sheet.locator(`[data-room-id="${target}"]`).click()
  await expect(sheet).toHaveCount(0)
  await expect.poll(() => posted.length).toBe(1)
  expect(posted[0]!.body).toBe('')
  expect(posted[0]!.fileIds).toHaveLength(3)
  expect(n).toBe(3)
})

test('the conversation already on screen behind the sheet, read part way up: the send lands at its bottom, in place of its entry', async ({ page }) => {
  await reset(page)
  await app(page, null)
  await rooms(page)
  // a long conversation: the reader is part way up it when the share comes
  const at = (i: number) => new Date(Date.parse('2026-11-07T08:00:00.000Z') + i * 60_000).toISOString()
  const older = Array.from({ length: 40 }, (_, i) => ({ id: `019a5f00-0000-7000-8000-${String(1000 + i).padStart(12, '0')}`, roomId: DESIGN, seq: i + 1, authorKind: 'user', author: { id: 'ben', name: '벤' }, askedBy: null, visibility: 'room', body: `메시지 ${i + 1}`, replyTo: null, mentions: [], files: [], createdAt: at(i), editedAt: null, deletedAt: null }))
  const posted: { body: string }[] = []
  await page.route(`**/api/rooms/${DESIGN}/messages*`, (r) => {
    if (r.request().method() === 'GET') return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items: older, nextCursor: null }) })
    const b = r.request().postDataJSON() as { body: string; clientMessageId: string }
    posted.push(b)
    return r.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ id: '019a5f00-0000-7000-8000-000000000803', roomId: DESIGN, seq: 41, authorKind: 'user', author: { id: 'olga', name: 'Olga' }, askedBy: null, visibility: 'room', body: b.body, replyTo: null, mentions: [], files: [], createdAt: new Date().toISOString(), editedAt: null, deletedAt: null, clientMessageId: b.clientMessageId }) })
  })
  await signIn(page)
  await page.goto(`/rooms/${DESIGN}`)
  const scroller = page.getByTestId('room-scroller')
  await expect(scroller.getByText('메시지 40', { exact: true })).toBeVisible()
  await scroller.evaluate((el) => { el.scrollTop = 0; el.dispatchEvent(new Event('scroll')) })
  await expect(scroller.getByText('메시지 40', { exact: true })).not.toBeInViewport()
  // the app takes a share while the room is on screen
  await page.evaluate(() => { const w = window as unknown as Win; w.share = { files: [], text: '여기 링크요 https://example.com/a', tooBig: [], id: 'share-7-test' }; sessionStorage.setItem('fake-share', JSON.stringify(w.share)); window.dispatchEvent(new Event('mycel:mobile-share')) })
  const sheet = page.getByRole('dialog', { name: translate('ko', 'shareIn.title') })
  await expect(sheet).toBeVisible()
  await sheet.locator(`[data-room-id="${DESIGN}"]`).click()
  await expect(sheet).toHaveCount(0)
  await expect(page).toHaveURL(new RegExp(`/rooms/${DESIGN}$`))
  await expect(scroller.getByText('여기 링크요', { exact: false })).toBeInViewport()
  await expect(page.getByTestId('toast')).toHaveCount(0)
  expect(posted.map((p) => p.body)).toEqual(['여기 링크요 https://example.com/a'])
  // the same room was not put on the history a second time: Back leaves it
  await page.goBack()
  await expect(page).not.toHaveURL(new RegExp(`/rooms/${DESIGN}$`))
})

test('signed out: the sign-in page shows nothing; after signing in the share is there', async ({ page }) => {
  await reset(page)
  await app(page, { files: [], text: 'Meeting notes: https://example.com/notes' })
  await rooms(page)
  await page.goto('/login')
  await expect(page.getByTestId('login-username')).toBeVisible()
  await page.waitForTimeout(300)
  expect(await heard(page)).toHaveLength(0)
  await signIn(page)
  const sheet = page.getByRole('dialog', { name: translate('ko', 'shareIn.title') })
  await expect(sheet).toBeVisible()
  await expect(sheet.getByTestId('share-in-what')).toContainText('Meeting notes')
  // the team line: the app's own team screen is one tap away
  await expect(sheet.getByTestId('share-in-switch-team')).toBeVisible()
  // ✕ puts it away: the app deletes it
  await sheet.getByRole('button', { name: translate('ko', 'common.close') }).click()
  await expect(sheet).toHaveCount(0)
  expect((await heard(page)).at(-1)).toMatchObject({ type: 'share-done' })
})

test('signed out and in again in the same window (back on Settings): the share that came meanwhile opens over the page', async ({ page }) => {
  await reset(page)
  await app(page, null)
  await rooms(page)
  await signIn(page)
  await signOut(page)
  await expect(page.getByTestId('login-username')).toBeVisible()
  // the app takes a share while the sign-in page is up (it keeps it; the page there does not ask)
  await page.evaluate(() => { const w = window as unknown as Win; w.share = { files: [], text: 'came while out', tooBig: [], id: 'share-9-test' }; sessionStorage.setItem('fake-share', JSON.stringify(w.share)); window.dispatchEvent(new Event('mycel:mobile-share')) })
  await page.getByTestId('login-username').fill(OWNER.username)
  await page.getByTestId('login-password').fill(OWNER.password)
  await page.getByTestId('login-submit').click()
  const sheet = page.getByRole('dialog', { name: translate('ko', 'shareIn.title') })
  await expect(sheet).toBeVisible()
  await expect(sheet.getByTestId('share-in-what')).toContainText('came while out')
  // Settings, where the sign-in came back to, closed for it: one dialog, in reach
  await expect(page).toHaveURL(/127\.0\.0\.1:\d+\/$/)
  await sheet.getByTestId('share-in-ask').click()
  await expect(page.getByTestId('composer-input')).toHaveValue('came while out')
})

test('an older app (no share-in-v1) is never asked', async ({ page }) => {
  await reset(page)
  await app(page, { files: [], text: 'x' }, { older: true })
  await signIn(page)
  await page.waitForTimeout(400)
  expect(await heard(page)).toHaveLength(0)
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

for (const locale of ['ko', 'en'] as const) {
  for (const scheme of ['light', 'dark'] as const) {
    test(`the sheet at 390, ${locale}, ${scheme}`, async ({ page }) => {
      test.skip(!SHOTS, 'screenshots only (SHOTS_DIR)')
      await page.emulateMedia({ colorScheme: scheme })
      await reset(page, { teamLocale: locale, usersFollowTeam: true })
      await app(page, { files: [{ name: 'IMG_0001.png', mime: 'image/png', bytes: PNG }, { name: 'IMG_0002.png', mime: 'image/png', bytes: PNG }, { name: 'Q4 proposal.pdf', mime: 'application/pdf', bytes: PDF }], text: 'https://example.com/offer', tooBig: ['long-video.mov'] })
      await rooms(page)
      await signIn(page)
      const sheet = page.getByRole('dialog', { name: translate(locale, 'shareIn.title') })
      await expect(sheet).toBeVisible()
      await expect(sheet.getByTestId('share-in-room')).toHaveCount(2)
      await page.waitForTimeout(400)
      await page.screenshot({ path: `${SHOTS}/share-in-390-${locale}-${scheme}.png` })
    })
  }
}
