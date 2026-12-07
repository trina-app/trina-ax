// A paste card (connect_service with `pasted`, components/chat/ProgramConnectCard.tsx; plan docs/AGENTS/plan/
// 20261206-0834-paste-mcp-command-connect.md PR-5): the person pasted a command and said "add this", the AI shows one
// card with the exact command (each secret as ••••), where it runs, who uses it and a field per secret, and the person
// connects it. Owner and member, at 1440 and 390, light and dark. "Everyone" is offered to an owner only; a value found
// in the person's message may be left empty; one that is not must be typed (sealed before it is sent); the caution line
// shows only for a command that is not exactly what was pasted. The mock plays the server (test/mock/server.ts
// "pasteconnect").
import path from 'node:path'
import { expect, test, type Page, type Request } from '@playwright/test'
import { realErrors, reset, signIn, watchConsole } from './helpers'

const MEMBER = { username: 'bob', password: 'bob password 1' }
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS_DIR) await page.getByTestId('connect-card').screenshot({ path: path.join(process.env.SHOTS_DIR, name) })
}
const full = async (page: Page, name: string) => {
  if (process.env.SHOTS_DIR) await page.screenshot({ path: path.join(process.env.SHOTS_DIR, name) })
}
async function ask(page: Page, text: string) {
  await page.getByTestId('composer-input').fill(text)
  await page.getByTestId('send').click()
}
const isConnect = (r: Request) => r.method() === 'POST' && /^\/api\/turns\/[^/]+\/connect$/.test(new URL(r.url()).pathname)

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [1440, 390] as const) {
    test(`owner, ${width} ${scheme}: the exact command, a filled field, Everyone offered; Connect sends no plain value`, async ({ page }) => {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
      await page.emulateMedia({ colorScheme: scheme })
      await reset(page)
      const errors = watchConsole(page)
      await signIn(page)
      await ask(page, 'pasteconnect 붙여줘')
      const card = page.getByTestId('connect-card')
      await expect(card).toBeVisible()
      await expect(card).toHaveAttribute('data-case', 'program')
      await expect(page.getByTestId('connect-title')).toContainText('acme-files')
      await expect(page.getByTestId('connect-program-command')).toHaveText('npx -y @acme/files-mcp@2.4.1 --workspace marketing-team-shared-folder --api-key ••••')
      await expect(page.getByTestId('connect-program-caution')).toHaveCount(0)
      // the field found in the person's message may stay empty
      await expect(page.getByTestId('connect-program-field-API_KEY')).toHaveAttribute('placeholder', /.+/)
      await expect(page.getByTestId('connect-program-reach')).toBeVisible()
      await expect(page.getByTestId('connect-access-everyone')).toBeVisible()
      // nothing overflows the card at this width
      const box = await card.boundingBox()
      expect(box!.width).toBeLessThanOrEqual(width)
      expect(await card.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
      await shot(page, `card-owner-${width}-${scheme}.png`)
      if (width === 390) await full(page, `page-owner-${width}-${scheme}.png`)
      await page.getByTestId('connect-access-everyone').check()
      const sent = page.waitForRequest(isConnect)
      await page.getByTestId('connect-submit').click()
      const body = (await sent).postDataJSON()
      expect(body).toMatchObject({ action: 'connect', requestId: 'pc-files', program: { items: [0], place: 'server', who: 'everyone' } })
      expect(body.program.values).toBeUndefined()
      await expect(card).toHaveCount(0)
      await expect(page.getByTestId('assistant-message').last()).toContainText('팀 서버에 추가했어요')
      expect(realErrors(errors)).toEqual([])
    })

    test(`member, ${width} ${scheme}: no Everyone; a value not in the message must be typed and goes sealed; the caution line`, async ({ page }) => {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
      await page.emulateMedia({ colorScheme: scheme })
      await reset(page)
      const errors = watchConsole(page)
      await signIn(page, MEMBER)
      await ask(page, 'pasteconnect caution 붙여줘')
      const card = page.getByTestId('connect-card')
      await expect(card).toBeVisible()
      await expect(page.getByTestId('connect-program-caution')).toBeVisible()
      await expect(page.getByTestId('connect-access-everyone')).toHaveCount(0)
      const submit = page.getByTestId('connect-submit')
      // API_KEY was found in the message (may stay empty); ACME_REGION was not: Connect waits for it
      await expect(submit).toBeDisabled()
      expect(await card.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
      await shot(page, `card-member-caution-${width}-${scheme}.png`)
      if (width === 390) await full(page, `page-member-caution-${width}-${scheme}.png`)
      const value = 'ap-northeast-2-region-value'
      await page.getByTestId('connect-program-field-ACME_REGION').fill(value)
      await expect(submit).toBeEnabled()
      const sent = page.waitForRequest(isConnect)
      await submit.click()
      const req = await sent
      expect(req.postData()).not.toContain(value)
      const body = req.postDataJSON()
      expect(body.program).toMatchObject({ items: [0], place: 'server', who: 'me' })
      expect(body.program.values).toEqual([{ item: 0, name: 'ACME_REGION', sealed: expect.objectContaining({ ct: expect.any(String) }) }])
      await expect(card).toHaveCount(0)
      // a member's sidebar asks for folders the mock's member cannot open (finance, the demo): 404s unrelated to the card
      expect(realErrors(errors).filter((e) => !/status of 404/.test(e))).toEqual([])
    })
  }
}

test('two servers in one paste: one row each with a tick box; only the ticked ones are sent', async ({ page }) => {
  await reset(page)
  const errors = watchConsole(page)
  await signIn(page)
  await ask(page, 'pasteconnect two 붙여줘')
  const card = page.getByTestId('connect-card')
  await expect(card).toBeVisible()
  await expect(page.getByTestId('connect-program-row')).toHaveCount(2)
  await shot(page, 'card-owner-two-1440-light.png')
  await page.getByTestId('connect-program-tick-1').uncheck()
  // the unticked row's field is gone, so nothing waits
  await expect(page.getByTestId('connect-program-field-API_KEY')).toHaveCount(0)
  const sent = page.waitForRequest(isConnect)
  await page.getByTestId('connect-submit').click()
  expect((await sent).postDataJSON().program).toMatchObject({ items: [0], place: 'server', who: 'me' })
  expect(realErrors(errors)).toEqual([])
})

test('from the desktop app: this computer or the team server; on this computer the keys are entered there, Everyone means the server', async ({ page }) => {
  await reset(page)
  const errors = watchConsole(page)
  await signIn(page)
  await ask(page, 'pasteconnect computer 붙여줘')
  const card = page.getByTestId('connect-card')
  await expect(card).toBeVisible()
  await expect(page.getByTestId('connect-program-place-computer')).toBeChecked()
  // on this computer: no field here, the desktop app asks for the keys
  await expect(page.getByTestId('connect-program-fields')).toHaveCount(0)
  await shot(page, 'card-owner-computer-1440-light.png')
  await page.getByTestId('connect-program-place-server').check()
  await expect(page.getByTestId('connect-program-fields')).toBeVisible()
  await page.getByTestId('connect-program-place-computer').check()
  // Everyone: a program on one computer cannot serve the team, so the choice goes
  await page.getByTestId('connect-access-everyone').check()
  await expect(page.getByTestId('connect-program-place-computer')).toHaveCount(0)
  await page.getByTestId('connect-access-me').check()
  await page.getByTestId('connect-program-place-computer').check()
  const sent = page.waitForRequest(isConnect)
  await page.getByTestId('connect-submit').click()
  const body = (await sent).postDataJSON()
  expect(body.program).toEqual({ items: [0], place: 'computer', who: 'me' })
  expect(realErrors(errors)).toEqual([])
})

test('an install line: a row of its own for the person alone; off while Everyone is chosen', async ({ page }) => {
  await reset(page)
  const errors = watchConsole(page)
  await signIn(page)
  await ask(page, 'pasteconnect install 붙여줘')
  await expect(page.getByTestId('connect-card')).toBeVisible()
  await expect(page.getByTestId('connect-program-row')).toHaveCount(2)
  await expect(page.getByTestId('connect-program-install-note')).toHaveCount(1)
  await shot(page, 'card-owner-install-1440-light.png')
  // Everyone: the install row is off (it installs for the person alone), so only the program is sent
  await page.getByTestId('connect-access-everyone').check()
  await expect(page.getByTestId('connect-program-tick-1')).toBeDisabled()
  await expect(page.getByTestId('connect-program-tick-1')).not.toBeChecked()
  await page.getByTestId('connect-access-me').check()
  await expect(page.getByTestId('connect-program-tick-1')).toBeChecked()
  const sent = page.waitForRequest(isConnect)
  await page.getByTestId('connect-submit').click()
  expect((await sent).postDataJSON().program).toEqual({ items: [0, 1], place: 'server', who: 'me' })
  expect(realErrors(errors)).toEqual([])
})

test('an install line alone: its title, the command and the note; no place, no reach line, no Everyone', async ({ page }) => {
  await reset(page)
  const errors = watchConsole(page)
  await signIn(page)
  await ask(page, 'pasteconnect installonly 붙여줘')
  await expect(page.getByTestId('connect-card')).toBeVisible()
  await expect(page.getByTestId('connect-program-command')).toHaveText("npm install -g --no-fund --no-audit 'cowsay'")
  await expect(page.getByTestId('connect-program-install-note')).toBeVisible()
  await expect(page.getByTestId('connect-program-reach')).toHaveCount(0)
  await expect(page.getByTestId('connect-access-everyone')).toHaveCount(0)
  await shot(page, 'card-owner-installonly-1440-light.png')
  const sent = page.waitForRequest(isConnect)
  await page.getByTestId('connect-submit').click()
  expect((await sent).postDataJSON().program).toEqual({ items: [0], place: 'server', who: 'me' })
  expect(realErrors(errors)).toEqual([])
})

test('Not now: the card closes and the answer goes on without it', async ({ page }) => {
  await reset(page)
  await signIn(page)
  await ask(page, 'pasteconnect 붙여줘')
  await expect(page.getByTestId('connect-card')).toBeVisible()
  await page.getByTestId('connect-skip').click()
  await expect(page.getByTestId('connect-card')).toHaveCount(0)
  await expect(page.getByTestId('assistant-message').last()).toContainText('추가하지 않았어요')
})
