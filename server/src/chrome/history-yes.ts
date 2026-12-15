// The person's one yes to Trina's AI searching the browsing history of all their browser profiles, kept until they turn
// history off for any profile (docs/decisions/20261215-history-one-ask-all-profiles.md; migration 713). Only Trina's own
// AI (chat/browser-history.ts) reads it; the person's MCP apps keep the per-profile yes.
import type { Database } from 'bun:sqlite'

export function historyYesAll(db: Database, userId: string): boolean {
  return !!db.query('SELECT 1 FROM user_chrome_history_yes WHERE user_id = ?').get(userId)
}

/** true: it changed. Audited by the caller. */
export function setHistoryYesAll(db: Database, userId: string, on: boolean): boolean {
  if (on) return db.query('INSERT OR IGNORE INTO user_chrome_history_yes (user_id, created_at) VALUES (?, ?)').run(userId, new Date().toISOString()).changes > 0
  return db.query('DELETE FROM user_chrome_history_yes WHERE user_id = ?').run(userId).changes > 0
}
