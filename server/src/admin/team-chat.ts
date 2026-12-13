// The team setting `teamChat` (docs/decisions/20261209-simple-member-ui.md, plan docs/AGENTS/plan/
// 20261209-0655-simple-member-ui.md Phase 1a): whether the team's chat rooms are on screen. Hidden is a screen choice
// only: rooms, their messages, their files and every address stay, and a project's room keeps its members.
//
// Its value is written once, the first time a server with this build starts (main.ts), and never flips by itself:
//   - `shown` when at least TEAM_CHAT_PEOPLE different active members (not guests) posted a real message in the last TEAM_CHAT_DAYS days in
//     a room that is not a project's own room (a 'room' link, rooms/project-room.ts isProjectRoom: the everyone room,
//     team rooms, group chats and DMs count, also one only linked to a project);
//   - else `hidden`; but a team where nobody ever wrote in a room (a new team) starts `shown` (20261213-team-chat-switch).
// A real message is a person's own words: not an event line (created, renamed, added …), not an app's post (app_id), not
// the AI's (author_kind 'ai'), not a deleted one, and not the welcome card's "Say hi" post (👋 … in the everyone room,
// components/onboarding/MemberWelcome.tsx HiRow; its words differ per language, its 👋 does not).
// Hidden takes general rooms (channels, groups) and DMs off the screen; a project's own room stays where it is, on its
// project's page and at its address, and the AI reads it and posts there as before (owner, 2026-12-09).
// An owner or admin switches it in Admin › Team settings › General, or the owner in the setup steps' invite step.
//
// Since docs/decisions/20261213-team-chat-switch.md there is a third value, `off`, written only by the switch (Admin ›
// Team settings, the setup steps' invite step; `hidden` stays what the 12-09 default wrote, a menu choice). `off` is
// enforced here on the server, not only a screen choice: for every person (guests too) a general room or DM is refused (403 `team_chat_off`: no new DM or group chat,
// no read, send, edit, file, member or app change), left out of lists, search, 알림 and realtime events, and an app's
// delivery into it is skipped. Nothing is deleted: turning it back on (`shown`) brings every room back as it was.
// A brand-new team (nobody ever wrote in a room at the first start) starts `shown`: the setup steps ask, ON by default.
import type { Database } from 'bun:sqlite'
import { TeamChat } from '@mycel/shared/api'
import { getSetting, setSetting, teamDefaultLocale } from './settings'
import { fail } from '../http/errors'
import { tr } from '../chat/i18n'

export const TEAM_CHAT_KEY = 'teamChat'
export const TEAM_CHAT_DAYS = 30
export const TEAM_CHAT_PEOPLE = 2
/** the welcome card's "Say hi" post starts with this (every language) */
const HI_MARK = '👋'

/** How many different people wrote a real message in a non-project room since `since` (ISO). */
export function roomTalkers(db: Database, since: string): number {
  const row = db.query(`
    SELECT COUNT(DISTINCT m.author_id) AS n
    FROM room_messages m
    JOIN rooms r ON r.id = m.room_id
    JOIN users u ON u.id = m.author_id AND u.guest = 0 AND u.status = 'active' AND u.deleted_at IS NULL
    WHERE m.author_kind = 'user' AND m.author_id IS NOT NULL
      AND m.event IS NULL AND m.app_id IS NULL AND m.deleted_at IS NULL
      AND m.created_at >= ?
      AND NOT EXISTS (SELECT 1 FROM room_project_links l WHERE l.room_id = r.id AND l.mode = 'room')
      AND NOT (r.kind = 'all' AND substr(ltrim(m.body), 1, length(?)) = ?)
  `).get(since, HI_MARK, HI_MARK) as { n: number }
  return row.n
}

/** The value the one-time upgrade writes (see the top of this file). */
export function teamChatDefault(db: Database, now = Date.now()): TeamChat {
  // a brand-new team (nobody ever wrote in a room): ON, as the setup steps' question starts (the owner may turn it off
  // there; docs/decisions/20261213-team-chat-switch.md)
  if (!db.query("SELECT 1 FROM room_messages WHERE author_kind = 'user' AND event IS NULL LIMIT 1").get()) return 'shown'
  const since = new Date(now - TEAM_CHAT_DAYS * 86_400_000).toISOString()
  return roomTalkers(db, since) >= TEAM_CHAT_PEOPLE ? 'shown' : 'hidden'
}

/** Writes the team's `teamChat` once (no stored value yet); returns the value written, or null when one was there. */
export function ensureTeamChat(db: Database, now = Date.now()): TeamChat | null {
  if (TeamChat.safeParse(getSetting(db, TEAM_CHAT_KEY)).success) return null
  const v = teamChatDefault(db, now)
  setSetting(db, TEAM_CHAT_KEY, v)
  return v
}

/** General rooms and DMs are out of the menus: `hidden` (the 12-09 default for a quiet team) or `off` (a server where
 * nothing was stored yet: shown, as before this setting). */
export function teamChatHidden(db: Database): boolean {
  const v = getSetting(db, TEAM_CHAT_KEY)
  return v === 'hidden' || v === 'off'
}

/** The team turned its chat OFF (`off`, written only by the switch: Admin or the setup steps): the server refuses
 * general rooms and DMs. A team with `hidden` stored (the 12-09 default) keeps working as before. */
export function teamChatOff(db: Database): boolean {
  // (a database without the settings table, a unit test's small one: not off, so a check that only asks this, as
  // chat/side-room.ts sideRoomOf does, answers as it did before the switch)
  try { return getSetting(db, TEAM_CHAT_KEY) === 'off' } catch { return false }
}

/** SQL: the room `a` is general (not a project's own room: a mode 'room' link). */
export const GENERAL_ROOM_SQL = (a: string) => `NOT EXISTS (SELECT 1 FROM room_project_links tcl WHERE tcl.room_id = ${a}.id AND tcl.mode = 'room')`

/** The team's chat is off and this room is a general room or DM (a project's own room never is). */
export function roomOff(db: Database, roomId: string): boolean {
  if (!teamChatOff(db)) return false
  return !db.query("SELECT 1 FROM room_project_links WHERE room_id = ? AND mode = 'room'").get(roomId)
}

/** The refusal's reason (ApiErrorBody params.reason); the web app's lib/teamChat.ts keeps the same word (not in
 * @mycel/shared/api: a change there would change the Chrome extension's inputs). */
export const TEAM_CHAT_OFF_REASON = 'team_chat_off'

/** 403 team_chat_off (TEAM_CHAT_OFF_REASON: the web app shows its own words for it, an older app the message), in the
 * team's language when the caller has none. */
export function refuseTeamChat(db: Database, locale = teamDefaultLocale(db)): never {
  return fail('forbidden', tr('teamChatOff', locale), { params: { reason: TEAM_CHAT_OFF_REASON } })
}

/** Refuses a general room or DM while the team's chat is off (roomOff). */
export function assertRoomOn(db: Database, roomId: string, locale?: Parameters<typeof refuseTeamChat>[1]): void {
  if (roomOff(db, roomId)) refuseTeamChat(db, locale)
}

/** Refuses making a DM or a group chat while the team's chat is off. */
export function assertTeamChatOn(db: Database, locale?: Parameters<typeof refuseTeamChat>[1]): void {
  if (teamChatOff(db)) refuseTeamChat(db, locale)
}
