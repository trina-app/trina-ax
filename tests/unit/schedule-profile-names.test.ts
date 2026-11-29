// QA A-77: a scheduled task's instruction showed a browser profile's raw id ("(id 01a22870-…)") on the Scheduled page.
// The AI learns each profile with its id and may write it into the task; people see the profile by name (the Scheduled
// page, the task's card), while the stored instruction keeps the id so a run still finds the profile after a rename.
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { API } from '@mycel/shared/api'
import { uuidv7 } from '@mycel/shared'
import { startHarness, type Harness } from '../lib/b-harness'
import { CONFIRMED } from '../lib/schedule-card'
import { profileIdsAsNames } from '../../server/src/chrome/store'
import type { ScheduleRow } from '../../server/src/chat/schedules'

setDefaultTimeout(60_000)
let h: Harness
beforeAll(async () => { h = await startHarness({ name: 'schedule-profile-names', timeZone: 'Asia/Seoul' }) })
afterAll(async () => { await h?.close() })

const WORK = uuidv7(), HOME = uuidv7(), OTHER = uuidv7()
const link = (id: string, user: string, label: string) => h.ctx.db.query("INSERT INTO chrome_links (id, user_id, token_hash, label, created_at) VALUES (?, ?, ?, ?, '2026-11-28T00:00:00Z')").run(id, user, 'h-' + id, label)

test('the person\'s profile ids read as the profiles\' names; another person\'s id and other text stay', () => {
  link(WORK, 'alice', 'Work'); link(HOME, 'alice', 'Home'); link(OTHER, 'bob', 'Bob\'s')
  const named = (t: string) => profileIdsAsNames(h.ctx.db, 'alice', t)
  expect(named(`Open Gmail in the "Work" profile (id ${WORK}) and list new mail.`)).toBe('Open Gmail in the "Work" profile and list new mail.')
  expect(named(`Use the browser profile (id ${HOME}).`)).toBe('Use the browser profile ("Home").')
  expect(named(`Use profile id ${WORK} for mail.`)).toBe('Use profile "Work" for mail.')
  expect(named(`"Work" (id ${WORK}; account a@example.com)`)).toBe('"Work" (account a@example.com)')
  expect(named(`profile: ${HOME}`)).toBe('profile: "Home"')
  expect(named(`not mine: ${OTHER}`)).toBe(`not mine: ${OTHER}`)
  expect(named('Summarise #general every morning.')).toBe('Summarise #general every morning.')
  // a "$" in a profile's name is shown as written (no replacement pattern: review)
  const PAY = uuidv7()
  link(PAY, 'alice', "Pay$'s")
  expect(named(`Open ${PAY} and check the inbox daily`)).toBe(`Open "Pay$'s" and check the inbox daily`)
})

test('the Scheduled page shows the instruction with the profile by name; the stored instruction keeps the id', async () => {
  const s = h.rt().schedules.create('alice', { title: 'Mail digest', prompt: `Open Gmail in the "Work" profile (id ${WORK}) and list new mail.`, repeat: 'daily', time: '09:00' }, undefined, CONFIRMED)
  const shown = (await h.api('alice').call(API.listSchedules)).items.find((x) => x.id === s.id)!
  expect(shown.prompt).toBe('Open Gmail in the "Work" profile and list new mail.')
  expect(shown.prompt).not.toContain(WORK)
  expect((h.ctx.db.query('SELECT prompt FROM schedules WHERE id = ?').get(s.id) as Pick<ScheduleRow, 'prompt'>).prompt).toContain(WORK)
})
