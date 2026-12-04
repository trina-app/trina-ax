// Component C's part of a deleted account (auth/account-removal.ts; registered by routes/files.ts init): their Google
// Drive sign-in (revoked at Google unless the same grant serves something else, as Disconnect does), their open sign-in
// flows, their Slack link, and the connection files kept for their chats. A Slack user token is revoked at Slack by the retire step at each start.
import type { AppContext } from '../context'
import { registerAccountCleanup } from '../auth/account-removal'
import { googleDriveOf } from './google-drive/oauth'
import { googleAppsOf } from './google-apps/service'
import { dropUserMedia } from './connections/media'
import { audit } from '../admin/audit'

export function registerConnectionsAccountCleanup(ctx: AppContext): void {
  registerAccountCleanup(ctx, {
    name: 'connections',
    rows: [
      'google_app_flows.user_id', 'integration_oauth_flows.user_id',
      'slack_email_changes.user_id', 'slack_install_flows.user_id', 'slack_links.user_id', 'slack_requests.user_id', 'slack_signin_flows.user_id', 'slack_threads.user_id',
      // older AI-made files found with one of their stored keys (connections/file-scan.ts): paths only
      'stored_key_files.user_id',
    ],
    covers: ['drive_connections.user_id', 'drive_oauth_flows.user_id'],
    // and the files their connections' answers and Gmail attachments left for their chats (connections/media.ts)
    after: async (c, userId) => { dropUserMedia(c.engineConfig.dataDir, userId); await googleDriveOf(c).forgetAccount(userId) },
  })
}

/** An owner or admin reset this person's password or made them a reset link (admin/users.ts resetPassword, the
 * createResetLink route; docs/decisions/20261204-admin-mfa-team-google-only.md): whoever holds the new way in could sign
 * in as the person, so the person's own Google data connections go first. Their Gmail, Calendar, Docs and Sheets
 * sign-ins lose their tokens and show "Reconnect"; their Google Drive is removed as account cleanup does; Google is then
 * asked to revoke by the rule of a Disconnect (not waited for). The team's Google connections are never touched.
 * Audited `user.google_data_dropped` (which apps, whether Drive; never an account or a token) when anything went. A
 * reset link made by the server's CLI (no admin) does not call this. */
export function dropPersonalGoogle(ctx: AppContext, userId: string, actor: string, via: 'reset_password' | 'reset_link'): void {
  const drive = !!ctx.db.query('SELECT 1 FROM drive_connections WHERE user_id = ?').get(userId)
  const g = googleAppsOf(ctx).dropPersonal(userId)
  // the Drive row goes synchronously (GoogleDrive.end deletes before its first await); revocation follows
  const driveGone = drive ? googleDriveOf(ctx).forgetAccount(userId) : Promise.resolve()
  if (drive || g.apps.length) audit(ctx.db, { actor, action: 'user.google_data_dropped', target: userId, detail: { via, drive, apps: g.apps } })
  void driveGone.catch(() => {}).then(() => g.revoke()).catch((err) => ctx.log.warn('revoking a reset person\'s Google sign-ins failed', { err }))
}
