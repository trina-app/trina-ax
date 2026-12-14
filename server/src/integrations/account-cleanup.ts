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
      'slack_email_changes.user_id', 'slack_install_flows.user_id', 'slack_links.user_id', 'slack_notice_dms.user_id', 'slack_requests.user_id', 'slack_signin_flows.user_id', 'slack_threads.user_id',
      // older AI-made files found with one of their stored keys (connections/file-scan.ts): paths only
      'stored_key_files.user_id',
    ],
    covers: ['drive_connections.user_id', 'drive_oauth_flows.user_id'],
    // and the files their connections' answers and Gmail attachments left for their chats (connections/media.ts)
    after: async (c, userId) => { dropUserMedia(c.engineConfig.dataDir, userId); await googleDriveOf(c).forgetAccount(userId) },
  })
}

/** An owner or admin reset this person's password, made them a reset link, or that link is being used (admin/users.ts
 * resetPassword, the createResetLink route, auth/accounts.ts completeReset;
 * docs/decisions/20261204-admin-mfa-team-google-only.md): whoever holds the new way in could sign in as the person, so
 * the person's own Google data connections go. Synchronous and called INSIDE the caller's write, before the new password
 * or link takes effect, so a failure rolls both back: their Gmail, Calendar, Docs and Sheets sign-ins lose their tokens
 * and show "Reconnect"; their Google Drive and every open Drive sign-in flow go as account cleanup removes them. Audited
 * `user.google_data_dropped` (which apps, whether Drive; never an account or a token) when a connection went. Returns
 * the step to run after the commit: Google is asked to revoke by the rule of a Disconnect (not while the same Google
 * account backs a team connection; not waited for). The team's Google connections are never touched. A reset link
 * made by the server's CLI (no admin) does not call this. */
export function takePersonalGoogle(ctx: AppContext, userId: string, actor: string, via: 'reset_password' | 'reset_link' | 'reset_link_used'): () => void {
  const drive = !!ctx.db.query('SELECT 1 FROM drive_connections WHERE user_id = ?').get(userId)
  // the apps first: the Drive's revocation rule then sees none of their tokens left
  const g = googleAppsOf(ctx).dropPersonal(userId)
  const driveRevoke = googleDriveOf(ctx).dropForReset(userId)
  if (drive || g.apps.length) audit(ctx.db, { actor, action: 'user.google_data_dropped', target: userId, detail: { via, drive, apps: g.apps } })
  return () => {
    void driveRevoke().catch(() => 'unavailable').then(() => g.revoke())
      .catch((err) => ctx.log.warn('revoking a reset person\'s Google sign-ins failed', { err }))
  }
}
