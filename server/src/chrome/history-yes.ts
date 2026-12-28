// The person's one yes to Trina's AI searching the browsing history of all their browser profiles, kept until they turn
// history off for any profile (docs/decisions/20261215-history-one-ask-all-profiles.md; migration 491). Only Trina's own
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

/** The one question's Always allow (user_chrome_everything, migration 493; docs/decisions/20261217-chrome-ext-one-prompt.md):
 * Trina's AI and the AI apps the person connected to <app> (MCP, the helper program) may use every site and the
 * history (where it is on) in all their profiles. Only this record covers those apps; the older answers above and in
 * all-sites.ts named Trina's AI only and keep covering just that. */
export function everythingOn(db: Database, userId: string): boolean {
  return !!db.query('SELECT 1 FROM user_chrome_everything WHERE user_id = ?').get(userId)
}

/** true: it changed. Audited by the caller. Set by the one question's Always allow (card, address card, the history
 * window that names sites) and by its twin in Settings, the all-profiles switch (20261218-settings-switch-equals-always-
 * allow); cleared by Settings (that switch off, history off for a profile) and the last unlink. */
export function setEverything(db: Database, userId: string, on: boolean, via?: 'card' | 'address_card' | 'history' | 'settings'): boolean {
  if (on) return db.query('INSERT OR IGNORE INTO user_chrome_everything (user_id, via, created_at) VALUES (?, ?, ?)').run(userId, via ?? 'card', new Date().toISOString()).changes > 0
  return db.query('DELETE FROM user_chrome_everything WHERE user_id = ?').run(userId).changes > 0
}
