// The team setting `teamChat` (docs/decisions/20261209-simple-member-ui.md, plan docs/AGENTS/plan/
// 20261209-0655-simple-member-ui.md Phase 1a): whether the team's chat rooms are on screen. Hidden is a screen choice
// only: rooms, their messages, their files and every address stay, and a project's room keeps its members.
//
// Its value is written once, the first time a server with this build starts (main.ts), and never flips by itself:
//   - `shown` when at least TEAM_CHAT_PEOPLE different active members (not guests) posted a real message in the last TEAM_CHAT_DAYS days in
//     a room that is not a project's own room (a 'room' link, rooms/project-room.ts isProjectRoom: the everyone room,
//     team rooms, group chats and DMs count, also one only linked to a project);
//   - else `hidden` (a new team has no messages, so it starts hidden).
// A real message is a person's own words: not an event line (created, renamed, added …), not an app's post (app_id), not
// the AI's (author_kind 'ai'), not a deleted one, and not the welcome card's "Say hi" post (👋 … in the everyone room,
// components/onboarding/MemberWelcome.tsx HiRow; its words differ per language, its 👋 does not).
// Hidden takes general rooms (channels, groups) and DMs off the screen; a project's own room stays where it is, on its
// project's page and at its address, and the AI reads it and posts there as before (owner, 2026-12-09).
// An owner or admin switches it in Admin › Team settings › General.
import type { Database } from 'bun:sqlite'
import { TeamChat } from '@mycel/shared/api'
import { getSetting, setSetting } from './settings'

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

/** The team hides its chat rooms (a server where nothing was stored yet: shown, as before this setting). */
export function teamChatHidden(db: Database): boolean {
  return getSetting(db, TEAM_CHAT_KEY) === 'hidden'
}
