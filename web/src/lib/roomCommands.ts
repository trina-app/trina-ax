// Slash commands in a room's message box, as in Slack (docs/decisions/20261214-room-slash-invite.md). One for now:
// `/invite @name [@name2 …]`, which adds those team members to the room through the call Add people makes
// (POST /api/rooms/:id/members). Typing "/" at the start of an empty box lists the commands (useSlashMenu.tsx); a
// message that starts with "/" but names no command ("/usr/bin is full") is sent as a message, as before.
import { mentionCanStart, type MentionToken } from './rooms'

/** The commands a room's box knows, by the word Slack uses (never translated: it is what people type). */
export const ROOM_COMMANDS = ['invite'] as const
export type RoomCommand = (typeof ROOM_COMMANDS)[number]

/** What is being typed as a command right now: the box holds only "/" and the start of a word (the caret at its end),
 * nothing else. null: no command menu. */
export function slashQuery(text: string, caret: number | null): string | null {
  if (caret !== null && caret !== text.length) return null
  const m = /^\/([a-z]*)$/i.exec(text)
  return m ? m[1]!.toLowerCase() : null
}

/** The commands whose name starts with what was typed after "/". */
export const matchCommands = (query: string, offered: readonly RoomCommand[]): RoomCommand[] => offered.filter((c) => c.startsWith(query.toLowerCase()))

/** "/invite" and a space (or only "/invite") at the very start: the box is an invite, not a message. The word is not
 * case-sensitive. A space before it sends the words as a message (" /invite is broken?"). */
export const INVITE_RE = /^\/invite(?=\s|$)/i
export const isInvite = (text: string): boolean => INVITE_RE.test(text)

/** Where the people of an invite start in the box (right after "/invite"), or -1. */
export const inviteArgsStart = (text: string): number => {
  const m = INVITE_RE.exec(text)
  return m ? m[0].length : -1
}

export interface InviteParse {
  /** the people named, once each, in the order written */
  ids: string[]
  /** what was typed that names nobody on the team, as written ("@bob", "bob") */
  unknown: string[]
}

/**
 * The people an invite names. A picked name (a token from the "@" list) counts as itself; what is left is read as typed
 * names: "@Name" or a bare name, matched against the team's people by their whole name, not case-sensitive, the
 * longest first (so "@Cy Park" finds "Cy Park", not "Cy"). Commas and spaces part names. Anything else is unknown.
 */
export function parseInvite(text: string, tokens: readonly MentionToken[], people: readonly { id: string; name: string }[]): InviteParse {
  const from = inviteArgsStart(text)
  if (from < 0) return { ids: [], unknown: [] }
  const ids: string[] = []
  const unknown: string[] = []
  const add = (id: string) => { if (!ids.includes(id)) ids.push(id) }
  // the picked names, and the text around them with each token blanked out (its place kept)
  let rest = text
  for (const tk of tokens) {
    if (tk.kind !== 'person' || tk.start < from) continue
    add(tk.id)
    rest = rest.slice(0, tk.start) + ' '.repeat(tk.end - tk.start) + rest.slice(tk.end)
  }
  const byLength = [...people].filter((p) => p.name.trim()).sort((a, b) => b.name.length - a.name.length)
  const parted = (i: number) => i >= rest.length || /[\s,]/.test(rest[i]!)
  let i = from
  while (i < rest.length) {
    if (/[\s,]/.test(rest[i]!)) { i++; continue }
    const at = rest[i] === '@' && mentionCanStart(rest, i) ? i + 1 : i
    // (piece by piece: lower-casing a whole text can change its length and move every place after it)
    const hit = byLength.find((p) => rest.slice(at, at + p.name.length).toLocaleLowerCase() === p.name.toLocaleLowerCase() && parted(at + p.name.length))
    if (hit) {
      add(hit.id)
      i = at + hit.name.length
      continue
    }
    let end = i
    while (end < rest.length && !/[\s,]/.test(rest[end]!)) end++
    const word = rest.slice(i, end)
    // a lone "@" (the list was closed) names nobody and is no mistake either
    if (word !== '@' && !unknown.includes(word)) unknown.push(word)
    i = end
  }
  return { ids, unknown }
}
