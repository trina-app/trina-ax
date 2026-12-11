// Voice input in the browser (lib/useVoiceInput.ts, components/VoiceBar.tsx): the mic and a transcription job into the
// box; the chat a recording names and the confidential note; holding Space (a computer: this Chromium hovers with a fine
// pointer) in the AI chat's box and a room's, a short tap typing a space, Esc, the job's own label while it runs, a
// click in a room (with the hint to hold Space next time), the ✦ side chat's box, no mic while "this server" lacks its
// tools; the wave moving with the microphone's sound, and the line that says so when the microphone gives none. Words go
// into the box and are never sent by themselves.
import { expect, test, type Page } from '@playwright/test'
import { reset, signIn } from './helpers'
import { ROOM_ID, routeRoom } from './rooms-mock'

// Chromium's fake microphone (a beep) stands in for a real one.
test.use({ launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] }, permissions: ['microphone', 'clipboard-read', 'clipboard-write'] })

// on a computer the mic says how to talk without it
const MIC = '음성 입력 (Space 길게)'

test('voice input goes through a transcription job into the composer', async ({ page }) => {
  await reset(page)
  await signIn(page)
  await page.getByRole('button', { name: MIC }).click()
  await expect(page.getByRole('group', { name: '녹음 중' })).toBeVisible()
  await page.waitForTimeout(1500)
  await page.getByRole('button', { name: '녹음 끝내기' }).click()
  await expect(page.getByTestId('composer-input')).toHaveValue('받아쓴 문장입니다')
  const log = (await (await page.request.post('/__test/log')).json()) as string[]
  expect(log).toContain('POST /api/transcribe')
})

const speech = async (page: import('@playwright/test').Page, provider: 'local' | 'openrouter', key = false) =>
  expect((await page.request.post('/__test/speech', { data: { provider, key } })).ok()).toBeTruthy()
const transcribeChats = async (page: import('@playwright/test').Page) => (await (await page.request.post('/__test/transcribe-chats')).json()) as (string | null)[]
const record = async (page: import('@playwright/test').Page) => {
  await page.getByRole('button', { name: MIC }).click()
  await expect(page.getByRole('group', { name: '녹음 중' })).toBeVisible()
  await page.waitForTimeout(800)
  await page.getByRole('button', { name: '녹음 끝내기' }).click()
}
const NOTE = '기밀 채팅에서는 녹음을 바깥 음성 서비스(OpenRouter)로 보내지 않아서 음성 입력을 쓸 수 없어요.'

test('voice input in a chat names that chat; on the new-chat page it names none', async ({ page }) => {
  await reset(page)
  await signIn(page)
  await record(page)
  await expect(page.getByTestId('composer-input')).toHaveValue('받아쓴 문장입니다')
  await page.getByTestId('send').click()
  await expect(page).toHaveURL(/\/c\/[0-9a-f-]{36}$/)
  const chatId = page.url().split('/c/')[1]!
  await expect(page.getByRole('button', { name: MIC })).toBeEnabled()
  await record(page)
  await expect(page.getByTestId('composer-input')).toHaveValue('받아쓴 문장입니다')
  expect(await transcribeChats(page)).toEqual([null, chatId])
})

test('a confidential chat with voice input through OpenRouter: the composer says why instead of recording', async ({ page }) => {
  await reset(page)
  await speech(page, 'openrouter', true)
  await signIn(page)
  await page.getByTestId('composer-input').fill('confidential plan')
  await page.getByTestId('send').click()
  await expect(page).toHaveURL(/\/c\/[0-9a-f-]{36}$/)
  // the page knows the chat is confidential (chat.updated, sent before the answer) before the mic is pressed; a click
  // before that records, and the server refuses it (the next test)
  await expect(page.getByTestId('assistant-message').last()).toHaveAttribute('data-status', 'done')
  await page.getByRole('button', { name: MIC }).click()
  await expect(page.getByRole('alert')).toContainText(NOTE)
  await expect(page.getByRole('group', { name: '녹음 중' })).toHaveCount(0)
  expect(await transcribeChats(page)).toEqual([])
})

test('the server is the gate: a recording it refuses shows its note in the composer', async ({ page }) => {
  await reset(page)
  await signIn(page)
  await page.getByTestId('composer-input').fill('confidential plan')
  await page.getByTestId('send').click()
  await expect(page).toHaveURL(/\/c\/[0-9a-f-]{36}$/)
  // the team moves voice input to OpenRouter after this page loaded (it still thinks it is on this server)
  await speech(page, 'openrouter', true)
  await record(page)
  await expect(page.getByRole('alert')).toContainText('기밀 채팅이라서 녹음을 바깥 음성 서비스(OpenRouter)로 보내지 않았어요.')
  await expect(page.getByTestId('composer-input')).toHaveValue('')
})

test('every chat confidential (Safe operations 1A): a new chat says why too; on this server the mic records', async ({ page }) => {
  await reset(page)
  expect((await page.request.post('/__test/confidential', { data: { all: true } })).ok()).toBeTruthy()
  await speech(page, 'openrouter', true)
  await signIn(page)
  await page.getByRole('button', { name: MIC }).click()
  await expect(page.getByRole('alert')).toContainText(NOTE)
  await speech(page, 'local')
  await page.reload()
  await record(page)
  await expect(page.getByTestId('composer-input')).toHaveValue('받아쓴 문장입니다')
  expect(await transcribeChats(page)).toEqual([null])
})

test('voice input through OpenRouter shows the words while recording; ✓ finishes with the last piece', async ({ page }) => {
  await reset(page)
  await speech(page, 'openrouter', true)
  await signIn(page)
  await page.getByRole('button', { name: MIC }).click()
  await expect(page.getByRole('group', { name: '녹음 중' })).toBeVisible()
  // the first piece is cut by 2.5 s of speech at the latest: its words show above the bar while it still records
  await expect(page.getByTestId('composer-text-held')).toContainText('받아쓴 문장입니다', { timeout: 12_000 })
  await expect(page.getByRole('group', { name: '녹음 중' })).toBeVisible()
  await page.getByRole('button', { name: '녹음 끝내기' }).click()
  await expect(page.getByTestId('voice-bar')).toHaveCount(0)
  await expect(page.getByTestId('composer-input')).toHaveValue(/^받아쓴 문장입니다( 받아쓴 문장입니다)*$/)
  const log = (await (await page.request.post('/__test/log')).json()) as string[]
  expect(log).toContain('POST /api/transcribe/piece')
  expect(log).not.toContain('POST /api/transcribe')
  // each piece names the app's language (Korean here) as a hint
  const hints = (await (await page.request.post('/__test/piece-languages')).json()) as (string | null)[]
  expect(hints.length).toBeGreaterThan(0)
  expect(hints.every((h) => h === 'ko')).toBe(true)
  expect((await transcribeChats(page)).every((c) => c === null)).toBe(true)
})

test('a piece the server says it did not use the hint for: the rest of the recording goes without it', async ({ page }) => {
  await reset(page)
  await speech(page, 'openrouter', true)
  await page.request.post('/__test/piece-languages', { data: { dropHint: true } })
  await signIn(page)
  await page.getByRole('button', { name: MIC }).click()
  await expect(page.getByTestId('composer-text-held')).toContainText('받아쓴 문장입니다', { timeout: 12_000 })
  await page.waitForTimeout(800)
  await page.getByRole('button', { name: '녹음 끝내기' }).click()
  await expect(page.getByTestId('voice-bar')).toHaveCount(0)
  const hints = (await (await page.request.post('/__test/piece-languages')).json()) as (string | null)[]
  expect(hints[0]).toBe('ko')
  expect(hints.length).toBeGreaterThan(1)
  expect(hints.slice(1).every((h) => h === null)).toBe(true)
})

test('Esc throws a live recording away: the box is back as it was', async ({ page }) => {
  await reset(page)
  await speech(page, 'openrouter', true)
  await signIn(page)
  await page.getByTestId('composer-input').fill('my draft')
  await page.getByRole('button', { name: MIC }).click()
  await expect(page.getByTestId('composer-text-held')).toContainText('my draft 받아쓴 문장입니다', { timeout: 12_000 })
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('voice-bar')).toHaveCount(0)
  await expect(page.getByTestId('composer-input')).toHaveValue('my draft')
})

/** hold Space in the focused box until the bar shows, then let it go */
async function holdSpace(page: Page) {
  await page.keyboard.down('Space')
  const bar = page.getByTestId('voice-bar')
  await expect(bar).toBeVisible()
  await expect(bar).toHaveAttribute('data-mode', 'hold')
  await expect(bar.getByTestId('voice-hint')).toHaveText('Space를 떼면 끝나요 · Esc 취소')
  await page.waitForTimeout(500)
  await page.keyboard.up('Space')
  await expect(bar).toHaveCount(0)
}

test('hold Space in the AI chat\'s box: it records while held, the words go into the box, nothing is sent', async ({ page }) => {
  await reset(page)
  await signIn(page)
  const box = page.getByTestId('composer-input')
  await box.click()
  // a short press does not record
  await page.keyboard.down('Space')
  await page.waitForTimeout(200)
  await expect(page.getByTestId('voice-bar')).toHaveCount(0)
  await page.keyboard.up('Space')
  await expect(box).toHaveValue(' ')
  await box.fill('')
  await holdSpace(page)
  await expect(box).toHaveValue('받아쓴 문장입니다')
  await expect(box).toBeFocused()
  await expect(page.getByTestId('voice-live')).toHaveText('텍스트를 넣었어요')
  expect(await transcribeChats(page)).toEqual([null])
  // not sent: still the new-chat page, the words waiting in the box
  await page.waitForTimeout(300)
  await expect(page).not.toHaveURL(/\/c\//)
  await expect(page.getByTestId('send')).toBeEnabled()

  // in a box with text the Space typed first is taken back (the caret between "a" and "b")
  await box.fill('ab')
  await box.press('ArrowLeft')
  await holdSpace(page)
  await expect(box).toHaveValue('ab 받아쓴 문장입니다')
})

test('Space is a Space when it is not held: a tap, fast typing, Space with another key, Shift', async ({ page }) => {
  await reset(page)
  await signIn(page)
  const box = page.getByTestId('composer-input')
  await box.click()
  await page.keyboard.press('Space')
  await expect(box).toHaveValue(' ')
  await box.fill('hello')
  await page.keyboard.press('Space')
  await expect(box).toHaveValue('hello ')
  await box.fill('')
  await page.keyboard.type('a b  c ')
  await expect(box).toHaveValue('a b  c ')
  // another key while Space is still down (fast typing): the space goes in first
  await box.fill('')
  await page.keyboard.down('Space')
  await page.keyboard.press('x')
  await page.keyboard.up('Space')
  await expect(box).toHaveValue(' x')
  await box.fill('')
  await page.keyboard.down('Shift')
  await page.keyboard.down('Space')
  await page.waitForTimeout(600)
  await page.keyboard.up('Space')
  await page.keyboard.up('Shift')
  await expect(page.getByTestId('voice-bar')).toHaveCount(0)
  expect(await transcribeChats(page)).toEqual([])
})

test('Esc cancels a held recording, and a transcription on its way', async ({ page }) => {
  await reset(page)
  await signIn(page)
  const box = page.getByTestId('composer-input')
  await box.fill('메모')
  await page.keyboard.down('Space')
  await expect(page.getByTestId('voice-bar')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('voice-bar')).toHaveCount(0)
  await page.keyboard.up('Space')
  // the space the hold took back stays out; the caret is back where it was
  await expect(box).toHaveValue('메모')
  await expect(box).toBeFocused()
  expect(await box.evaluate((t: HTMLTextAreaElement) => [t.selectionStart, t.selectionEnd])).toEqual([2, 2])
  expect(await transcribeChats(page)).toEqual([])

  await page.request.post('/__test/transcribe-progress', { data: { message: '받아쓰는 중', progress: null, ms: 5000 } })
  await box.fill('메모')
  await holdSpace(page)
  await expect(box).toHaveAttribute('aria-busy', 'true')
  await page.keyboard.press('Escape')
  await expect(box).not.toHaveAttribute('aria-busy', 'true')
  await expect(box).not.toHaveAttribute('readonly', '')
  await page.waitForTimeout(5500)
  await expect(box).toHaveValue('메모')
})

test('Esc for a menu opened during a clicked recording closes the menu and leaves the recording on', async ({ page }) => {
  await reset(page)
  await signIn(page)
  await page.getByRole('button', { name: MIC }).click()
  const bar = page.getByRole('group', { name: '녹음 중' })
  await expect(bar).toBeVisible()
  // the recording that ends with ✓ waits there with the focus (a keyboard start too)
  await expect(bar.getByRole('button', { name: '녹음 끝내기' })).toBeFocused()
  // a menu outside the box (the box's own + gives way to the bar while recording: QA TC-1400)
  await page.getByTestId('account-menu').click()
  await expect(page.getByRole('menu')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(bar).toBeVisible()
  // Esc aimed at the bar cancels it
  await bar.getByRole('button', { name: '녹음 끝내기' }).focus()
  await page.keyboard.press('Escape')
  await expect(bar).toHaveCount(0)
  expect(await transcribeChats(page)).toEqual([])
})

test('while the job runs its own label shows (a first recording downloads the speech model), the box read-only and focused', async ({ page }) => {
  await reset(page)
  await page.request.post('/__test/transcribe-progress', { data: { message: '음성 인식 모델 내려받는 중 (488 MB, 처음 한 번만)', progress: 0.25, ms: 2500 } })
  await signIn(page)
  const box = page.getByTestId('composer-input')
  await box.click()
  await holdSpace(page)
  await expect(box).toHaveAttribute('placeholder', '음성 인식 모델 내려받는 중 (488 MB, 처음 한 번만) · 25%')
  await expect(box).toHaveAttribute('readonly', '')
  await expect(box).toHaveAttribute('aria-busy', 'true')
  await expect(box).toBeFocused()
  await expect(page.getByRole('button', { name: MIC })).toBeDisabled()
  await expect(box).toHaveValue('받아쓴 문장입니다')
  await expect(box).not.toHaveAttribute('readonly', '')
  // a box with text: the label shows over it
  await box.fill('회의 메모')
  await holdSpace(page)
  await expect(page.getByTestId('voice-progress')).toHaveText('음성 인식 모델 내려받는 중 (488 MB, 처음 한 번만) · 25%')
  await expect(box).toHaveValue('회의 메모 받아쓴 문장입니다')
  await expect(page.getByTestId('voice-progress')).toHaveCount(0)
})

test('a recording that waits for its turn says it waits, then the job\'s own label once it starts (TC-154 F1)', async ({ page }) => {
  await reset(page)
  // another voice input holds the one transcription slot for 1.5 s
  await page.request.post('/__test/transcribe-progress', { data: { message: '받아쓰는 중', progress: null, ms: 3500, queuedMs: 1500 } })
  await signIn(page)
  const box = page.getByTestId('composer-input')
  await box.click()
  await holdSpace(page)
  await expect(box).toHaveAttribute('placeholder', '다른 받아쓰기가 끝나길 기다리는 중…')
  await expect(box).toHaveAttribute('aria-busy', 'true')
  await expect(box).toHaveAttribute('placeholder', '받아쓰는 중')
  await expect(box).toHaveValue('받아쓴 문장입니다')
  // a box with text: the waiting shows over it too
  await box.fill('회의 메모')
  await holdSpace(page)
  await expect(page.getByTestId('voice-progress')).toHaveText('다른 받아쓰기가 끝나길 기다리는 중…')
  await expect(page.getByTestId('voice-progress')).toHaveText('받아쓰는 중')
  await expect(box).toHaveValue('회의 메모 받아쓴 문장입니다')
})

test.describe('rooms', () => {
  // the room's answers come through page.route, which does not see what the app's service worker fetches
  test.use({ serviceWorkers: 'block' })
  const ROOT = { id: '019a5f00-0000-7000-8000-000000000001', author: { id: 'sora', name: '소라님' }, body: '시안 봤어요' }

  test('hold Space in a room\'s box: the words go in as text, nothing is sent, no chat is named', async ({ page }) => {
    await reset(page)
    const room = await routeRoom(page, { members: [{ id: 'sora', name: '소라님' }], messages: [ROOT] })
    await signIn(page)
    await page.goto(`/rooms/${ROOM_ID}`)
    const box = page.getByTestId('room-input')
    await box.click()
    await page.keyboard.press('Space')
    await expect(box).toHaveValue(' ')
    await box.fill('')
    await holdSpace(page)
    await expect(box).toHaveValue('받아쓴 문장입니다')
    await expect(box).toBeFocused()
    await page.waitForTimeout(300)
    expect(room.sent).toEqual([])
    expect(await transcribeChats(page)).toEqual([null])
    await page.getByTestId('room-send').click()
    await expect.poll(() => room.sent.map((m) => m.body)).toEqual(['받아쓴 문장입니다'])
  })

  test('a room with voice input through OpenRouter: the words show above the bar while recording, nothing is sent', async ({ page }) => {
    await reset(page)
    await speech(page, 'openrouter', true)
    const room = await routeRoom(page, { members: [{ id: 'sora', name: '소라님' }], messages: [ROOT] })
    await signIn(page)
    await page.goto(`/rooms/${ROOM_ID}`)
    const composer = page.getByTestId('room-composer')
    await composer.getByRole('button', { name: MIC }).click()
    const bar = page.getByRole('group', { name: '녹음 중' })
    await expect(page.getByTestId('room-text-held')).toContainText('받아쓴 문장입니다', { timeout: 12_000 })
    await expect(bar).toBeVisible()
    await bar.getByRole('button', { name: '녹음 끝내기' }).click()
    await expect(bar).toHaveCount(0)
    await expect(page.getByTestId('room-input')).toHaveValue(/^받아쓴 문장입니다( 받아쓴 문장입니다)*$/)
    expect(room.sent).toEqual([])
    expect((await transcribeChats(page)).every((c) => c === null)).toBe(true)
  })

  test('a click in a room records until ✓, with the hint to hold Space until that was used once; a thread has the mic too', async ({ page }) => {
    await reset(page)
    await routeRoom(page, { members: [{ id: 'sora', name: '소라님' }], messages: [ROOT] })
    await signIn(page)
    await page.goto(`/rooms/${ROOM_ID}`)
    const composer = page.getByTestId('room-composer')
    // the text on top; in the row under it the clip on the left, the mic right before send (as in ChatGPT's box)
    const [clip, input, mic, send] = await Promise.all([composer.getByTestId('room-attach'), composer.getByTestId('room-input'), composer.getByRole('button', { name: MIC }), composer.getByTestId('room-send')].map(async (l) => (await l.boundingBox())!))
    expect(clip!.x).toBeLessThan(mic!.x)
    expect(mic!.x).toBeLessThan(send!.x)
    for (const c of [clip!, mic!, send!]) expect(c.y).toBeGreaterThanOrEqual(input!.y + input!.height - 1)
    await composer.getByRole('button', { name: MIC }).click()
    const bar = page.getByRole('group', { name: '녹음 중' })
    await expect(bar).toHaveAttribute('data-mode', 'toggle')
    await expect(bar.getByTestId('voice-hint')).toHaveText('다음엔 입력창에서 Space를 길게 눌러 보세요')
    await page.waitForTimeout(800)
    await bar.getByRole('button', { name: '녹음 끝내기' }).click()
    await expect(page.getByTestId('room-input')).toHaveValue('받아쓴 문장입니다')
    await expect(page.getByTestId('room-input')).toBeFocused()
    // once Space was held, a click shows no hint
    await page.getByTestId('room-input').fill('')
    await holdSpace(page)
    await expect(page.getByTestId('room-input')).toHaveValue('받아쓴 문장입니다')
    await composer.getByRole('button', { name: MIC }).click()
    await expect(bar).toBeVisible()
    await expect(bar.getByTestId('voice-hint')).toHaveCount(0)
    await bar.getByRole('button', { name: '녹음 취소' }).click()
    await expect(bar).toHaveCount(0)
    await expect(page.getByTestId('room-input')).toHaveValue('받아쓴 문장입니다')

    await page.goto(`/rooms/${ROOM_ID}/t/${ROOT.id}`)
    const thread = page.getByTestId('room-thread')
    await expect(thread.getByRole('button', { name: MIC })).toBeVisible()
    const inThread = await Promise.all([thread.getByTestId('room-input'), thread.getByRole('button', { name: MIC }), thread.getByTestId('room-send')].map(async (l) => (await l.boundingBox())!.x))
    expect([...inThread].sort((a, b) => a - b)).toEqual(inThread)
    await thread.getByTestId('room-input').click()
    await holdSpace(page)
    await expect(thread.getByTestId('room-input')).toHaveValue('받아쓴 문장입니다')
    // one recording at a time: while the room's box records, the thread's mic (on screen beside it) waits
    const roomBox = page.getByTestId('room-composer').first()
    await roomBox.getByRole('button', { name: MIC }).click()
    await expect(roomBox.getByTestId('voice-bar')).toBeVisible()
    await expect(thread.getByRole('button', { name: MIC })).toBeDisabled()
    await roomBox.getByTestId('voice-cancel').click()
    await expect(thread.getByRole('button', { name: MIC })).toBeEnabled()
  })

  // docs/DECISIONS.md "Voice input on a team's own server: the key turns it on": "this server" without ffmpeg (an office
  // Mac) turns voice input off, so the mic no longer shows and then fails every recording, in the AI chat and in rooms
  test('"this server" without ffmpeg: no mic for the owner nor a member, and Space stays a Space', async ({ page }) => {
    await reset(page)
    await speech(page, 'local')
    expect((await page.request.post('/__test/speech-host', { data: { localMissing: ['ffmpeg'] } })).ok()).toBeTruthy()
    await routeRoom(page, { members: [{ id: 'sora', name: '소라님' }], messages: [ROOT] })
    await signIn(page)
    await expect(page.getByTestId('composer-input')).toBeVisible()
    await expect(page.getByRole('button', { name: MIC })).toHaveCount(0)
    await page.goto(`/rooms/${ROOM_ID}`)
    await expect(page.getByTestId('room-input')).toBeVisible()
    await expect(page.getByRole('button', { name: MIC })).toHaveCount(0)
    await page.context().clearCookies()
    await signIn(page, { username: 'bob', password: 'bob password 1' })
    for (const [where, box] of [['/', 'composer-input'], [`/rooms/${ROOM_ID}`, 'room-input']] as const) {
      if (where !== '/') await page.goto(where)
      await expect(page.getByTestId(box)).toBeVisible()
      await expect(page.getByRole('button', { name: MIC })).toHaveCount(0)
      await page.getByTestId(box).click()
      await page.keyboard.down('Space')
      await page.waitForTimeout(700)
      await page.keyboard.up('Space')
      await expect(page.getByTestId('voice-bar')).toHaveCount(0)
      await expect(page.getByTestId(box)).toHaveValue(' ')
    }
    expect(await transcribeChats(page)).toEqual([])
  })

  test('every chat confidential and voice input through OpenRouter: a room says why instead of recording', async ({ page }) => {
    await reset(page)
    expect((await page.request.post('/__test/confidential', { data: { all: true } })).ok()).toBeTruthy()
    await speech(page, 'openrouter', true)
    await routeRoom(page, { members: [{ id: 'sora', name: '소라님' }], messages: [ROOT] })
    await signIn(page)
    await page.goto(`/rooms/${ROOM_ID}`)
    await page.getByTestId('room-composer').getByRole('button', { name: MIC }).click()
    await expect(page.getByTestId('room-voice-error')).toHaveText('모든 채팅이 기밀로 다뤄지는 동안에는 녹음을 바깥 음성 서비스(OpenRouter)로 보내지 않아서 대화에서 음성 입력을 쓸 수 없어요. 글로 입력해 주세요.')
    await expect(page.getByRole('group', { name: '녹음 중' })).toHaveCount(0)
    expect(await transcribeChats(page)).toEqual([])
  })

  // the ✦ side chat's box (rooms/SideChatPanel.tsx, docs/decisions/20261117-side-chat-mic.md)
  const openSide = async (page: Page) => {
    await routeRoom(page, { members: [{ id: 'sora', name: '소라님' }], messages: [ROOT] })
    await signIn(page)
    await page.goto(`/rooms/${ROOM_ID}`)
    await page.getByTestId('room-side-chat-button').click()
    const side = page.getByTestId('room-side-chat')
    await expect(side.getByTestId('side-chat-empty')).toBeVisible()
    return side
  }

  test('the ✦ side chat: the mic right before send; a click records until ✓, Space held records too; the words go into its box, nothing is sent, and the recording names the side chat', async ({ page }) => {
    await reset(page)
    const side = await openSide(page)
    const input = side.getByTestId('side-chat-input')
    // the text on top; in the row under it the clip on the left, the mic right before send, as in the room's box
    const [clip, text, mic, send] = await Promise.all([side.getByTestId('side-chat-attach'), input, side.getByRole('button', { name: MIC }), side.getByTestId('side-chat-send')].map(async (l) => (await l.boundingBox())!))
    expect(clip!.x).toBeLessThan(mic!.x)
    expect(mic!.x + mic!.width).toBeLessThanOrEqual(send!.x)
    for (const c of [clip!, mic!, send!]) expect(c.y).toBeGreaterThanOrEqual(text!.y + text!.height - 1)
    const box = (await side.getByTestId('side-chat-box').boundingBox())!
    await side.getByRole('button', { name: MIC }).click()
    const bar = side.getByRole('group', { name: '녹음 중' })
    await expect(bar).toHaveAttribute('data-mode', 'toggle')
    // the box keeps its size while the bar stands in the row's place; the placeholder stays on top
    await expect(side.getByTestId('side-chat-text-held')).toHaveText('이 대화에 대해 트리나에게 묻기…')
    const recording = (await side.getByTestId('side-chat-box').boundingBox())!
    expect(Math.abs(recording.height - box.height)).toBeLessThanOrEqual(1)
    expect(Math.abs(recording.y - box.y)).toBeLessThanOrEqual(1)
    // one recording at a time: the room's mic beside it waits
    await expect(page.getByTestId('room-composer').getByRole('button', { name: MIC })).toBeDisabled()
    await page.waitForTimeout(800)
    await bar.getByRole('button', { name: '녹음 끝내기' }).click()
    await expect(input).toHaveValue('받아쓴 문장입니다')
    await expect(input).toBeFocused()
    await expect(page.getByTestId('room-composer').getByRole('button', { name: MIC })).toBeEnabled()
    // never sent by itself: no side chat was made, and the room got nothing
    await page.waitForTimeout(300)
    await expect(side.getByTestId('side-chat-empty')).toBeVisible()
    await expect(page.getByTestId('room-input')).toHaveValue('')
    expect(await transcribeChats(page)).toEqual([null])
    // sent by the person: the side chat is made; the next recording names it (Space held in the box)
    const asked = page.waitForRequest((r) => r.method() === 'POST' && /^\/api\/chats\/[^/]+\/messages$/.test(new URL(r.url()).pathname))
    await side.getByTestId('side-chat-send').click()
    const chatId = new URL((await asked).url()).pathname.split('/')[3]!
    await expect(input).toHaveValue('')
    await input.click()
    await page.keyboard.press('Space')
    await expect(input).toHaveValue(' ')
    await input.fill('')
    await holdSpace(page)
    await expect(input).toHaveValue('받아쓴 문장입니다')
    await expect(input).toBeFocused()
    expect(await transcribeChats(page)).toEqual([null, chatId])
    // Esc throws a recording away: the box is as it was
    await side.getByRole('button', { name: MIC }).click()
    await expect(bar).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(bar).toHaveCount(0)
    await expect(input).toHaveValue('받아쓴 문장입니다')
    // "New chat" during a recording: the recording goes with the chat it was for, and the new chat's box is empty
    await side.getByRole('button', { name: MIC }).click()
    await expect(bar).toBeVisible()
    await side.getByTestId('side-chat-new').click()
    await expect(bar).toHaveCount(0)
    await expect(input).toHaveValue('')
    await expect(side.getByRole('button', { name: MIC })).toBeEnabled()
    expect(await transcribeChats(page)).toEqual([null, chatId])
  })

  test('the ✦ side chat with voice input through OpenRouter: the words show above the bar while recording', async ({ page }) => {
    await reset(page)
    await speech(page, 'openrouter', true)
    const side = await openSide(page)
    await side.getByTestId('side-chat-input').fill('my draft')
    await side.getByRole('button', { name: MIC }).click()
    const bar = side.getByRole('group', { name: '녹음 중' })
    await expect(side.getByTestId('side-chat-text-held')).toContainText('my draft 받아쓴 문장입니다', { timeout: 12_000 })
    await expect(bar).toBeVisible()
    await bar.getByRole('button', { name: '녹음 끝내기' }).click()
    await expect(bar).toHaveCount(0)
    await expect(side.getByTestId('side-chat-input')).toHaveValue(/^my draft 받아쓴 문장입니다( 받아쓴 문장입니다)*$/)
    const log = (await (await page.request.post('/__test/log')).json()) as string[]
    expect(log).toContain('POST /api/transcribe/piece')
    expect(log).not.toContain('POST /api/transcribe')
    await expect(side.getByTestId('side-chat-empty')).toBeVisible()
  })

  test('the ✦ side chat while every chat is confidential and voice input goes to OpenRouter: it says why instead of recording; voice input off: no mic', async ({ page }) => {
    await reset(page)
    expect((await page.request.post('/__test/confidential', { data: { all: true } })).ok()).toBeTruthy()
    await speech(page, 'openrouter', true)
    const side = await openSide(page)
    await side.getByRole('button', { name: MIC }).click()
    await expect(side.getByTestId('side-chat-voice-error')).toContainText(NOTE)
    await expect(page.getByRole('group', { name: '녹음 중' })).toHaveCount(0)
    expect(await transcribeChats(page)).toEqual([])
    // "this server" without its tools: voice input can't be used, so no mic in the side chat either
    await speech(page, 'local')
    expect((await page.request.post('/__test/speech-host', { data: { localMissing: ['ffmpeg'] } })).ok()).toBeTruthy()
    await page.reload()
    // the ✦ side chat was open, so it comes back by itself after a reload (QA TC-4963); a click on its button would close it
    await expect(side.getByTestId('side-chat-input')).toBeVisible()
    await expect(side.getByRole('button', { name: MIC })).toHaveCount(0)
  })
})

test.describe('a finger on the mic (a phone)', () => {
  test.use({ serviceWorkers: 'block', hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } })
  // one session for the whole test: the browser keeps the touch between its events
  let cdp: import('@playwright/test').CDPSession
  const touch = async (_page: Page, type: 'touchStart' | 'touchMove' | 'touchEnd', at?: { x: number; y: number }) => {
    await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: at ? [{ x: at.x, y: at.y }] : [] })
  }

  test('held, it records until the finger lets go; a tap records until ✓; sliding away cancels', async ({ page }) => {
    await reset(page)
    const room = await routeRoom(page, { members: [{ id: 'sora', name: '소라님' }], messages: [] })
    await signIn(page)
    await page.goto(`/rooms/${ROOM_ID}`)
    cdp = await page.context().newCDPSession(page)
    // a touch screen: no Space hint in the mic's name
    const mic = page.getByTestId('room-composer').getByRole('button', { name: '음성으로 입력' })
    const input = page.getByTestId('room-input')
    const bar = page.getByTestId('voice-bar')
    const centre = async () => {
      const b = (await mic.boundingBox())!
      return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
    }

    let at = await centre()
    await touch(page, 'touchStart', at)
    await expect(bar).toBeVisible()
    await expect(bar).toHaveAttribute('data-mode', 'hold')
    await expect(bar.getByTestId('voice-hint')).toHaveText('손을 떼면 끝나요 · 밀어서 취소')
    await page.waitForTimeout(400)
    await touch(page, 'touchEnd')
    await expect(input).toHaveValue('받아쓴 문장입니다')
    expect(room.sent).toEqual([])

    // a tap: on until ✓ (the tap's click reaches neither ✕ nor ✓ under the finger)
    await input.fill('')
    at = await centre()
    await touch(page, 'touchStart', at)
    await touch(page, 'touchEnd')
    await expect(bar).toBeVisible()
    await page.waitForTimeout(700)
    await expect(bar).toHaveAttribute('data-mode', 'toggle')
    await bar.getByTestId('voice-done').click()
    await expect(input).toHaveValue('받아쓴 문장입니다')

    // sliding away cancels
    await input.fill('')
    at = await centre()
    await touch(page, 'touchStart', at)
    await expect(bar).toBeVisible()
    await touch(page, 'touchMove', { x: at.x + 120, y: at.y - 40 })
    await expect(bar).toHaveCount(0)
    await touch(page, 'touchEnd')
    await page.waitForTimeout(400)
    await expect(input).toHaveValue('')
    expect(await transcribeChats(page)).toEqual([null, null])
  })
})

// The wave (lib/recorder.ts): Chromium's fake microphone beeps about once a second.
const SILENT = '아직 소리가 들리지 않아요. 말하고 있다면 마이크를 확인해 주세요.'
const secondsShown = async (page: Page) => Number(((await page.getByTestId('voice-time').textContent()) ?? '').split(':')[1])
const waveHeights = (page: Page) =>
  page.getByTestId('voice-wave').locator('span').evaluateAll((bars) => bars.map((b) => parseFloat((b as HTMLElement).style.height)))
/** the tallest bar seen while watching for `ms` */
const tallest = async (page: Page, ms: number) => {
  let max = 0
  for (const end = Date.now() + ms; Date.now() < end; await page.waitForTimeout(40)) max = Math.max(max, ...(await waveHeights(page)))
  return max
}

test('the wave moves with the sound of the microphone, and nothing is said about the microphone', async ({ page }) => {
  await reset(page)
  await signIn(page)
  await page.getByRole('button', { name: MIC }).click()
  const bar = page.getByRole('group', { name: '녹음 중' })
  await expect(bar).toBeVisible()
  expect(await waveHeights(page)).toHaveLength(32)
  // a beep: bars well over the 3 px dot; between beeps they come back down
  await expect.poll(async () => Math.max(...(await waveHeights(page))), { intervals: [30], timeout: 5000 }).toBeGreaterThan(12)
  await expect.poll(async () => Math.max(...(await waveHeights(page))), { intervals: [30], timeout: 5000 }).toBeLessThan(8)
  // well past the 3 seconds after which a recording that heard nothing says so
  await expect.poll(() => secondsShown(page)).toBeGreaterThanOrEqual(4)
  await expect(bar.getByTestId('voice-hint')).toHaveText('다음엔 입력창에서 Space를 길게 눌러 보세요')
  await expect(bar.getByTestId('voice-hint')).not.toHaveAttribute('data-silent')
  await page.getByTestId('voice-cancel').click()

  // held Space takes the same microphone path
  await page.getByTestId('composer-input').focus()
  await page.keyboard.down(' ')
  await expect(bar).toBeVisible()
  await expect.poll(async () => Math.max(...(await waveHeights(page))), { intervals: [30], timeout: 5000 }).toBeGreaterThan(12)
  await page.keyboard.press('Escape')
  await page.keyboard.up(' ')
})

test('a microphone that gives no sound: the wave stays flat and the bar says so, until the first sound', async ({ page }) => {
  // the microphone's track switched off: it records, and every sample is silence (a muted or wrong input does the same)
  await page.addInitScript(() => {
    const md = navigator.mediaDevices
    const real = md.getUserMedia.bind(md)
    md.getUserMedia = async (c) => {
      const s = await real(c)
      s.getAudioTracks().forEach((t) => (t.enabled = false))
      ;(window as unknown as { __mic: MediaStream }).__mic = s
      return s
    }
  })
  await reset(page)
  await signIn(page)
  await page.getByRole('button', { name: MIC }).click()
  const bar = page.getByRole('group', { name: '녹음 중' })
  await expect(bar).toBeVisible()
  // a flat wave first; then the words stand where it was
  expect(await tallest(page, 1000)).toBe(3)
  await expect(bar.getByTestId('voice-hint')).toHaveText(SILENT, { timeout: 8000 })
  await expect(bar.getByTestId('voice-hint')).toHaveAttribute('data-silent', 'true')
  await expect(page.getByTestId('voice-wave')).toHaveCount(0)
  await expect(page.getByTestId('voice-live')).toHaveText(SILENT)
  // the recording itself went on
  expect(await secondsShown(page)).toBeGreaterThanOrEqual(3)

  // sound arrives: the line goes, the wave moves
  await page.evaluate(() => (window as unknown as { __mic: MediaStream }).__mic.getAudioTracks().forEach((t) => (t.enabled = true)))
  await expect(bar.getByTestId('voice-hint')).toHaveText('다음엔 입력창에서 Space를 길게 눌러 보세요')
  await expect.poll(async () => Math.max(...(await waveHeights(page))), { intervals: [30], timeout: 5000 }).toBeGreaterThan(12)
  // "녹음 중" is not read out again over the person's first words
  await expect(page.getByTestId('voice-live')).toHaveText('')
  await page.getByTestId('voice-cancel').click()

  // held Space: the bar keeps saying how the hold ends; the live region says that nothing is heard
  // (the next recording's track is switched off again)
  await page.getByTestId('composer-input').focus()
  await page.keyboard.down(' ')
  await expect(bar).toBeVisible()
  await expect(page.getByTestId('voice-live')).toHaveText(SILENT, { timeout: 8000 })
  await expect(bar.getByTestId('voice-hint')).toHaveText('Space를 떼면 끝나요 · Esc 취소')
  await expect(page.getByTestId('voice-wave')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await page.keyboard.up(' ')
})

test('audio the browser did not start by itself is started: the wave moves', async ({ page }) => {
  // an AudioContext that starts suspended, as a browser makes one when its rule about sound without a click applies
  await page.addInitScript(() => {
    const Real = window.AudioContext
    // (plain fields: the test runner's helpers for private ones are not in the page)
    window.AudioContext = class extends Real {
      suspended_: Promise<void>
      resumed_ = false
      constructor(o?: AudioContextOptions) {
        super(o)
        this.suspended_ = super.suspend()
      }
      override get state() {
        return this.resumed_ ? super.state : 'suspended'
      }
      override resume() {
        this.resumed_ = true
        return this.suspended_.then(() => super.resume())
      }
    }
  })
  await reset(page)
  await signIn(page)
  await page.getByRole('button', { name: MIC }).click()
  const bar = page.getByRole('group', { name: '녹음 중' })
  await expect(bar).toBeVisible()
  await expect.poll(async () => Math.max(...(await waveHeights(page))), { intervals: [30], timeout: 5000 }).toBeGreaterThan(12)
  await expect.poll(() => secondsShown(page)).toBeGreaterThanOrEqual(4)
  await expect(bar.getByTestId('voice-hint')).not.toHaveAttribute('data-silent')
  await page.getByTestId('voice-cancel').click()
})

test('a live recording (words while talking) with a silent microphone says so too; at the first sound the line goes and the words show', async ({ page }) => {
  await page.addInitScript(() => {
    const md = navigator.mediaDevices
    const real = md.getUserMedia.bind(md)
    md.getUserMedia = async (c) => {
      const s = await real(c)
      s.getAudioTracks().forEach((t) => (t.enabled = false))
      ;(window as unknown as { __mic: MediaStream }).__mic = s
      return s
    }
  })
  await reset(page)
  await speech(page, 'openrouter', true)
  await signIn(page)
  await page.getByRole('button', { name: MIC }).click()
  const bar = page.getByRole('group', { name: '녹음 중' })
  await expect(bar).toBeVisible()
  await expect(bar.getByTestId('voice-hint')).toHaveText(SILENT, { timeout: 8000 })
  await expect(page.getByTestId('voice-wave')).toHaveCount(0)

  await page.evaluate(() => (window as unknown as { __mic: MediaStream }).__mic.getAudioTracks().forEach((t) => (t.enabled = true)))
  await expect(bar.getByTestId('voice-hint')).not.toHaveAttribute('data-silent')
  await expect.poll(async () => Math.max(...(await waveHeights(page))), { intervals: [30], timeout: 5000 }).toBeGreaterThan(12)
  // the live words above the bar, the bar still there without the line
  await expect(page.getByTestId('composer-text-held')).toContainText('받아쓴 문장입니다', { timeout: 12_000 })
  await expect(bar).toBeVisible()
  await expect(bar.getByTestId('voice-hint')).not.toHaveAttribute('data-silent')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('voice-bar')).toHaveCount(0)
})

test('audio the browser starts only later than the wait: the recording is kept whole, the wave comes back, no word about the microphone meanwhile', async ({ page }) => {
  // an AudioContext that stays paused through the first request to start it and starts at one made 2.5 s later
  await page.addInitScript(() => {
    const Real = window.AudioContext
    window.AudioContext = class extends Real {
      suspended_: Promise<void>
      born_ = Date.now()
      resumed_ = false
      constructor(o?: AudioContextOptions) {
        super(o)
        this.suspended_ = super.suspend()
      }
      override get state() {
        return this.resumed_ ? super.state : 'suspended'
      }
      override resume() {
        if (Date.now() - this.born_ < 2500) return new Promise<void>(() => {})
        this.resumed_ = true
        return this.suspended_.then(() => super.resume())
      }
    }
  })
  await reset(page)
  await speech(page, 'openrouter', true)
  await signIn(page)
  await page.getByRole('button', { name: MIC }).click()
  const bar = page.getByRole('group', { name: '녹음 중' })
  await expect(bar).toBeVisible({ timeout: 15_000 })
  // paused: a flat wave, and the microphone is not blamed
  expect(await tallest(page, 800)).toBe(3)
  await expect.poll(async () => Math.max(...(await waveHeights(page))), { intervals: [30], timeout: 8000 }).toBeGreaterThan(12)
  await expect.poll(() => secondsShown(page)).toBeGreaterThanOrEqual(4)
  await expect(bar.getByTestId('voice-hint')).not.toHaveAttribute('data-silent')
  // not live (the sound was paused when it started): the whole recording goes to be transcribed at ✓
  await page.getByRole('button', { name: '녹음 끝내기' }).click()
  await expect(page.getByTestId('composer-input')).toHaveValue('받아쓴 문장입니다')
  const log = (await (await page.request.post('/__test/log')).json()) as string[]
  expect(log).toContain('POST /api/transcribe')
})
