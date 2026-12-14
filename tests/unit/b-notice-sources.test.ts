// 알림 keeps every source Activity had (docs/decisions/20261209-simple-member-ui-2.md): the notice tables the Inbox
// lists are pinned here, so a change that drops one from the list fails, and a new notice table in a migration must be
// placed (listed, pushed only, or a send-once mark that is no notice).
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { activityTabHas, ANSWER_CODES, type InboxNotification } from '@mycel/shared/api'
import { LISTED_TABLES, NOTICE_TABLES, PUSH_ONLY_TABLES } from '../../server/src/notifications/service'

/** Every notice table 알림 lists today (room_notices make their rows through rooms/inbox.ts roomRows). */
const LISTED = [
  'notification_inbox', 'skill_notices', 'dev_env_notices', 'integration_request_notices', 'onboarding_notices',
  'team_join_notices', 'onboarding_goal_notices', 'room_notices', 'account_deletion_notices', 'account_deletion_due_notices',
  'integration_template_notices', 'drive_share_notices', 'skill_merge_notices', 'credential_change_notices', 'handover_notices',
  'project_notices', 'service_request_notices', 'service_request_closed_notices', 'stored_key_file_notices', 'reset_link_notices',
  'hosting_notices', 'engine_start_notices', 'storage_notices', 'room_app_notices', 'room_app_leaver_notices', 'chat_share_notices',
  'file_share_notices', 'chat_thread_notices', 'access_request_notices', 'chat_lost_notices', 'chat_left_notices',
  'google_connect_notices', 'group_notices', 'room_added_notices', 'artifact_comment_notices',
]
/** Kept as notices but never listed: an AI chat's answer (the chat list's markers show it), a person's message in a
 * shared chat, to Trina or to the people (the chat row's number shows it; a mention of me in either is listed through
 * chat_notices_all, notifications/service.ts CHAT_MENTIONS). */
const NOT_LISTED = ['chat_answer_notices', 'chat_message_notices', 'chat_people_notices']
/** Tables named *_notices that are no notice at all: "told once per period" marks. */
const MARKS = ['budget_notices', 'credential_notices']

describe('알림 lists every notice source', () => {
  test('every pinned table is listed', () => {
    for (const t of LISTED) expect(LISTED_TABLES).toContain(t)
    expect([...LISTED_TABLES].sort()).toEqual([...LISTED].sort())
  })

  test('the tables never listed are the pushed-only ones, and only those', () => {
    const all = new Set<string>([...NOTICE_TABLES, ...PUSH_ONLY_TABLES])
    expect([...all].filter((t) => !LISTED_TABLES.includes(t)).sort()).toEqual([...NOT_LISTED].sort())
  })

  test('every notice table a migration makes is placed', () => {
    const dir = join(import.meta.dir, '../../server/migrations')
    const made = new Set<string>()
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.sql'))) {
      for (const m of readFileSync(join(dir, f), 'utf8').matchAll(/CREATE TABLE(?: IF NOT EXISTS)? ([a-z_]+_notices)\b/g)) made.add(m[1]!)
    }
    const placed = new Set([...LISTED, ...NOT_LISTED, ...MARKS])
    expect([...made].filter((t) => !placed.has(t))).toEqual([])
    // and every listed one exists (a renamed table would list nothing)
    for (const t of LISTED.filter((x) => x !== 'notification_inbox')) expect(made.has(t)).toBe(true)
  })
})

describe('나를 부른 것 (calls)', () => {
  const room = (reason: 'mention' | 'everyone' | 'reply' | 'message', code: 'room.dm' | 'room.mention' = 'room.dm') =>
    ({ code, room: { id: 'r', from: 'A', kind: 'team', reason } }) as Pick<InboxNotification, 'code' | 'room' | 'chatThread'>
  test('a mention of me, @everyone and a mention in a chat thread are calls', () => {
    expect(activityTabHas(room('mention'), 'calls')).toBe(true)
    expect(activityTabHas(room('everyone'), 'calls')).toBe(true)
    expect(activityTabHas(room('message', 'room.mention'), 'calls')).toBe(true)
    expect(activityTabHas({ code: 'chat.thread_reply', chatThread: { mention: true } } as never, 'calls')).toBe(true)
  })
  test('Trina answering my ask is a call', () => {
    for (const code of ANSWER_CODES) expect(activityTabHas({ code } as never, 'calls')).toBe(true)
  })
  test('a message to me in a DM or a group DM is a call, as Slack counts DMs with mentions', () => {
    expect(activityTabHas({ ...room('message'), room: { id: 'r', from: 'A', kind: 'dm', reason: 'message' } } as never, 'calls')).toBe(true)
    expect(activityTabHas({ ...room('reply'), room: { id: 'r', from: 'A', kind: 'dm', reason: 'reply', thread: 'm1' } } as never, 'calls')).toBe(true)
    expect(activityTabHas({ ...room('message'), room: { id: 'r', from: 'A', kind: 'group', reason: 'message' } } as never, 'calls')).toBe(true)
  })
  test('a plain reply in a channel\'s thread, a thread reply without a mention and the app’s own notices are not', () => {
    expect(activityTabHas(room('reply'), 'calls')).toBe(false)
    expect(activityTabHas({ code: 'chat.thread_reply', chatThread: { mention: false } } as never, 'calls')).toBe(false)
    for (const code of ['chat.shared', 'file.shared', 'project.joined', 'connection.reconnect', 'file.access_requested']) expect(activityTabHas({ code } as never, 'calls')).toBe(false)
  })
})
