// Send while a file is still uploading, as in Slack (docs/decisions/20261210-send-while-uploading.md): on a slowed
// upload, Send works in the middle; the message shows in the chat at once with the file's progress and the box is empty
// again; nothing is posted (no turn) until the upload ends; then the message goes with the file and Trina answers.
import { expect, test, type Page } from '@playwright/test'
import { reset, signIn } from './helpers'

/** Uploads go at this speed (Chromium's network emulation); the rest of the page as it is. */
async function slowUploads(page: Page, bytesPerSecond: number) {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Network.enable')
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: bytesPerSecond })
}
const pdf = (name: string, size: number) => ({ name, mimeType: 'application/pdf', buffer: Buffer.alloc(size, 7) })
/** the messages posted to the mock server so far */
const posts = async (page: Page) => ((await (await page.request.post('/__test/log')).json()) as string[]).filter((l) => /^POST \/api\/chats\/[^/]+\/messages$/.test(l)).length

test.beforeEach(({ browserName }) => test.skip(browserName !== 'chromium', 'the network emulation is a Chromium tool'))

test('Send in the middle of an upload: shown at once, posted and answered once the file is up', async ({ page }) => {
  await reset(page)
  await signIn(page)
  // the bytes are in after a while, and the server takes a moment more to finish: time to send in the middle
  await page.request.post('/__test/upload-delay', { data: { ms: 2500 } })
  await slowUploads(page, 400_000)
  await page.getByTestId('file-input').setInputFiles(pdf('proposal.pdf', 1_000_000))
  const chip = page.getByTestId('attachment-chip')
  await expect(chip).toHaveAttribute('data-status', 'uploading')
  await page.getByTestId('composer-input').fill('이걸 바탕으로 리서치해서 하나 만들어봐')
  const send = page.getByTestId('send')
  await expect(send).toBeEnabled()
  const before = await posts(page)
  await send.click()

  // the chat opens with the message in it, the file still on its way; the box is empty again
  const user = page.getByTestId('user-message').last()
  await expect(user).toContainText('이걸 바탕으로 리서치해서 하나 만들어봐')
  const going = user.getByTestId('send-upload-chip')
  await expect(going).toHaveAttribute('data-status', 'uploading')
  await expect(going).toContainText('proposal.pdf')
  await expect(user.getByTestId('send-waiting-uploads')).toBeVisible()
  await expect(page.getByTestId('composer-input')).toHaveValue('')
  await expect(page.getByTestId('attachment-chip')).toHaveCount(0)
  // no turn yet
  expect(await posts(page)).toBe(before)
  await expect(page.getByTestId('assistant-message')).toHaveCount(0)

  // the upload ends: the message is posted with the file, and Trina answers
  await expect(page.getByTestId('assistant-message').first()).toBeVisible({ timeout: 20_000 })
  expect(await posts(page)).toBe(before + 1)
  const sent = page.getByTestId('user-message').last()
  await expect(sent.getByTestId('send-upload-chip')).toHaveCount(0)
  await expect(sent).toContainText('proposal.pdf')
})
