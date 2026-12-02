// A connected service's call failed because its sign-in stopped working (a token that expired or was revoked, a key the
// service now refuses, Google's invalid_grant): the server raises that connection's own connect card with reconnect
// words at once, the same card connect_service shows (chat/connect-service.ts), so the person gets a button in the chat
// and never directions to Settings (audit 2026-12-02 #5: "go to Settings › Connectors › Google Calendar and press
// Reconnect" in plain text, while a never-connected Gmail got a card). It does not wait for the AI to call
// connect_service: the failed call's result says the card was shown and what came of it, so the AI writes one short
// line. Any connection the person can fix: their own (an MCP server, an HTTP API, Gmail, Calendar, Docs or Sheets), one
// made from an admin's template, and a team connection for an owner or admin. A member's team connection, an admin's
// shared Google account, a scheduled run, Slack and a sub-agent's call get no card: the call's own words stay.
import type { Database } from 'bun:sqlite'
import { getRow, isAdmin, activeUser, type Row } from '../integrations/connections/store'
import { SCREEN } from '../policy/refusal'
import { connectService } from './connect-service'
import { questionsWaitInCall } from './open-questions'
import type { TurnExec } from './turn'

/** what the card of each connection came to in this answer: a second failed call does not raise it again */
const raised = new WeakMap<TurnExec, Map<string, string>>()

/** Who fixes this connection's sign-in, as the person whose turn it is: on a card here ('card'), or someone else. */
export function reconnectWay(db: Database, row: Row, userId: string): 'card' | 'admin' | 'admin_google' | 'none' {
  const viewer = activeUser(db, userId)
  if (!viewer || viewer.role === 'guest' || row.local_app || row.auth === 'none') return 'none'
  if (row.scope === 'personal') return row.owner_user_id === userId ? 'card' : 'none'
  // a team connection: an owner or admin fixes it on its card; the team's shared Google account in Admin
  if (!isAdmin(viewer.role)) return 'admin'
  return row.google_app ? 'admin_google' : 'card'
}

/** The words added to the failed call's result (null: nothing to add, the call's own words stay as they are). `main`:
 * the main AI's call (a sub-agent cannot raise a card). */
export async function reconnectAfterFailure(exec: TurnExec, integrationId: string, main: boolean): Promise<string | null> {
  const { rt, spec } = exec
  // nobody at a screen to press it (a scheduled run keeps its own "needs a sign-in" outcome; Slack has no such card),
  // a restricted run, or a sub-agent: the call's own words stay
  if (!main || questionsWaitInCall(spec.clientKind) || exec.restricted) return null
  const row = getRow(rt.db, integrationId)
  if (!row) return null
  const L = spec.locale
  const way = reconnectWay(rt.db, row, spec.userId)
  if (way === 'none') return null
  if (way === 'admin') return `${row.name} is a team connection, and its sign-in stopped working. Only an owner or admin can sign it in again, in ${SCREEN.adminMcp(L)}. Tell the person that in one short line.`
  if (way === 'admin_google') return `${row.name} is the team's shared Google account, and its sign-in stopped working. This person is an admin: they sign it in again in ${SCREEN.adminMcp(L)} › ${row.name}. Tell them that in one short line.`
  const done = raised.get(exec) ?? new Map<string, string>()
  raised.set(exec, done)
  const before = done.get(row.id)
  if (before !== undefined) return `${row.name}'s sign-in stopped working, and its card to sign in again was already shown in this answer (${before}). Do not ask again; say in one short line that it needs a new sign-in.`
  // marked before the card opens: a second failed call meanwhile does not raise a second card
  done.set(row.id, 'still open')
  // (connect_service takes the connection's id for every kind: a Google app's and a template's go to their own card)
  const out = await connectService(exec, { name: row.name.slice(0, 60).trim() || 'connection', connection: row.id }, { quiet: true })
  const said = out.content.map((c) => (c.type === 'text' ? c.text : '')).join(' ').trim()
  done.set(row.id, said.slice(0, 1000))
  // no card went up (personal connections off, a Google app the team account covers, the service down: connect_service
  // ended early): only its words, never "the app showed the person its card"
  if (/-> no card\b/.test(out.summary ?? '')) return `${row.name}'s sign-in stopped working (it expired or was taken back at the service). ${said}`
  return `${row.name}'s sign-in stopped working (it expired or was taken back at the service), so the app at once showed the person its card to sign in again, right here in the chat; you need not call connect_service, and never send them to Settings for it. What came of the card: ${said} If it is connected now, go on with what was asked (as its next says, when it says one); otherwise say in one short line that it needs a new sign-in.`
}
