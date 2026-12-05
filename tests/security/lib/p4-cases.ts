import type { Spec } from './cases'
import { USER_OF, type Who } from './world'

/** Configured OAuth flows have separate synthetic-provider tests. This permanent matrix also covers disabled setup. */
export const P4_SPECS: Record<string, Spec> = {
  oftenAsked: { build: c => c.get('/api/questions/often-asked?userId=alice&groupId=marketing'), scope: 'self' },
  // a problem report (system/problem-reports.ts): the matrix server has no intake, so nobody can send one (404); an answer
  // the caller cannot open is refused as not found either way (tests/unit/problem-reports.test.ts)
  sendProblemReport: { build: c => c.post('/api/problem-reports', { text: 'matrix', screen: 'chat', client: { kind: 'web', version: null, os: 'other' }, answer: { messageId: '00000000-0000-7000-8000-000000000000', withConversation: true } }), scope: 'nobody' },
  // folder sync (server/src/sync/): link a chat's project folder: only the people who see that chat (its project's
  // members); changes and send of a synced folder nobody linked: refused for everyone (tests/unit/b-sync-routes.test.ts)
  syncLink: { build: (c, w) => c.post('/api/sync/link', { chatId: w.ids.teamChat }), scope: 'team-chat' },
  syncChanges: { build: (c, w) => c.get(`/api/sync/00000000-0000-7000-8000-000000000000/changes?chatId=${w.ids.teamChat}`), scope: 'nobody' },
  syncSend: { build: (c, w) => c.post('/api/sync/00000000-0000-7000-8000-000000000000/send', { meta: JSON.stringify({ chatId: w.ids.teamChat, base: null }) }), scope: 'nobody' },
  // GitHub mode (server/src/sync/github.ts): the mode, the repository list (only the caller's own personal GitHub
  // connection: none in this world, so not_connected) and setting it: only the people who see that chat
  // (tests/unit/b-sync-github.test.ts)
  syncMode: { build: (c, w) => c.get(`/api/sync/mode?chatId=${w.ids.teamChat}`), scope: 'team-chat' },
  syncGitHubRepos: { build: (c, w) => c.get(`/api/sync/github/repos?chatId=${w.ids.teamChat}`), scope: 'team-chat' },
  setSyncGitHub: { build: (c, w) => c.post('/api/sync/github', { chatId: w.ids.teamChat, owner: 'acme', repo: 'web' }), scope: 'team-chat' },
  // an admin's reset of a project's GitHub choice: admins only (auth level), and a project with none is 404 for them
  resetSyncGitHub: { build: c => c.del('/api/admin/sync/github/00000000-0000-7000-8000-000000000000'), scope: 'nobody' },
  // a synced folder's Version history (server/src/sync/history.ts, restore.ts): the list of synced folders is the caller's
  // own (only folders they can open); the history, a point, restore and restart of a folder nobody linked: refused for
  // everyone (tests/unit/b-sync-history.test.ts)
  syncFolders: { build: c => c.get('/api/sync/folders'), scope: 'self' },
  syncHistory: { build: c => c.get('/api/sync/00000000-0000-7000-8000-000000000000/history'), scope: 'nobody' },
  syncPoint: { build: c => c.get(`/api/sync/00000000-0000-7000-8000-000000000000/history/${'a'.repeat(40)}`), scope: 'nobody' },
  syncRestore: { build: c => c.post('/api/sync/00000000-0000-7000-8000-000000000000/restore', { commit: 'a'.repeat(40) }), scope: 'nobody' },
  syncRestart: { build: c => c.post('/api/sync/00000000-0000-7000-8000-000000000000/restart', {}), scope: 'nobody' },
  popularSkills: { build: c => c.get('/api/skills/popular'), scope: 'self' },
  listScheduleTemplates: { build: c => c.get('/api/schedule-templates'), scope: 'self' },
  createScheduleFromTemplate: {
    build: c => c.post('/api/schedule-templates', { requestId: crypto.randomUUID(), templateId: 'daily-file-index', version: 1,
      sourcePath: 'shared', outputPath: `users/${USER_OF[c.label as Who] ?? 'nobody'}/reports`, time: '09:00' }), scope: 'self',
    check: (r, _w, who) => { if (r.status < 300 && r.json?.outputPath !== `users/${USER_OF[who]}/reports`) throw new Error('template output is not private to the caller') },
  },
  listNotifications: { build: c => c.get('/api/notifications?userId=alice'), scope: 'self' },
  getNotification: { build: c => c.get('/api/notifications/00000000-0000-7000-8000-000000000000'), scope: 'nobody' },
  markAllNotificationsRead: { build: c => c.post('/api/notifications/read', { tab: 'all' }), scope: 'self' },
  markNotificationRead: { build: c => c.post('/api/notifications/00000000-0000-7000-8000-000000000000/read'), scope: 'nobody' },
  getNotificationPreferences: { build: c => c.get('/api/notification-preferences?userId=alice'), scope: 'self' },
  updateNotificationPreferences: { build: c => c.patch('/api/notification-preferences', { scheduleSuccess: false, roomLevel: 'direct', roomThreadReplies: true, quietHours: { on: false, start: '22:00', end: '08:00', weekends: false } }), scope: 'self' },
  getPushSettings: { build: c => c.get('/api/push'), scope: 'self' },
  subscribePush: { build: c => c.post('/api/push/subscriptions', { consent: true, endpoint: 'https://fcm.googleapis.com/fcm/send/synthetic-matrix', keys: { p256dh: 'B'.repeat(87), auth: 'A'.repeat(22) } }), scope: 'self' },
  updatePushSettings: { build: c => c.patch('/api/push', { enabled: false }), scope: 'self' },
  unsubscribePush: { build: c => c.del('/api/push/subscriptions/00000000-0000-7000-8000-000000000000'), scope: 'nobody' },
  registerPushDevice: { build: c => c.post('/api/push/devices', { consent: true, platform: 'ios', environment: 'production', token: 'ab'.repeat(32) }), scope: 'self' },
  unregisterPushDevice: { build: c => c.del('/api/push/devices/00000000-0000-7000-8000-000000000000'), scope: 'nobody' },
  // public by design (the app removes its device after a team switch, without the old team's session); 204 for anyone
  removePushDevice: { build: c => c.post('/api/push/devices/00000000-0000-7000-8000-000000000000/remove', { key: 'A'.repeat(43) }), scope: 'byLevel' },
  // public by design (the iPhone's notification extension, with the label key; no session): {} for every failure
  labelPushDevice: { build: c => c.post('/api/push/devices/00000000-0000-7000-8000-000000000000/label', { key: 'A'.repeat(43), notificationId: 'n-1' }), scope: 'byLevel' },
  // Settings › Notifications › Phone: where phone notifications go (owners and admins only; 'off' needs no network)
  getPushGateway: { build: c => c.get('/api/admin/push-gateway'), scope: 'byLevel' },
  setPushGateway: { build: c => c.put('/api/admin/push-gateway', { choice: 'off' }), scope: 'byLevel' },
  myDriveConnection: { build: c => c.get('/api/integrations/google-drive?userId=alice'), scope: 'self' },
  authorizeDrive: { build: c => c.post('/api/integrations/google-drive/authorize', {}), scope: 'self' },
  driveFlow: { build: c => c.get('/api/integrations/google-drive/flows/00000000-0000-7000-8000-000000000000'), scope: 'nobody' },
  completeDriveFlow: { build: c => c.post('/api/integrations/google-drive/flows/00000000-0000-7000-8000-000000000000/complete', {}), scope: 'self' },
  cancelDriveFlow: { build: c => c.del('/api/integrations/google-drive/flows/00000000-0000-7000-8000-000000000000'), scope: 'nobody' },
  // the desktop app's one-time code (google-drive/app-return.ts): an unknown code finishes nothing for anyone
  claimDriveFlow: { build: c => c.post('/api/integrations/google-drive/claim', { code: 'A'.repeat(43) }), scope: 'nobody' },
  disconnectDrive: { build: c => c.del('/api/integrations/google-drive'), scope: 'self' },
  // Admin › App connectors: setting up Google (admins only; this world has no public address, so a 409 after the check)
  driveAdminStatus: { build: c => c.get('/api/admin/google-drive'), scope: 'byLevel' },
  setDriveClient: { build: c => c.put('/api/admin/google-drive/client', { clientId: 'matrix-client', clientSecret: 'matrix-secret' }), scope: 'byLevel' },
  // Drives shared with the team and the members' switch (admins only; c-drive-shares covers a configured server)
  setDriveMembers: { build: c => c.put('/api/admin/google-drive/members', { on: false }), scope: 'byLevel' },
  // Gmail, Calendar, Docs and Sheets (routes/google-apps.ts): own connection only; flows belong to the session that started them
  myGoogleApps: { build: c => c.get('/api/integrations/google-apps?userId=alice'), scope: 'self' },
  authorizeGoogleApp: { build: c => c.post('/api/integrations/google-apps/gmail/authorize', {}), scope: 'self' },
  googleAppFlow: { build: c => c.get('/api/integrations/google-apps/gmail/flows/00000000-0000-7000-8000-000000000000'), scope: 'nobody' },
  completeGoogleAppFlow: { build: c => c.post('/api/integrations/google-apps/gmail/flows/00000000-0000-7000-8000-000000000000/complete', {}), scope: 'nobody' },
  cancelGoogleAppFlow: { build: c => c.del('/api/integrations/google-apps/gmail/flows/00000000-0000-7000-8000-000000000000'), scope: 'nobody' },
  updateGoogleApp: { build: c => c.patch('/api/integrations/google-apps/gmail', { writePolicy: 'ask' }), scope: 'self' },
  disconnectGoogleApp: { build: c => c.del('/api/integrations/google-apps/gmail'), scope: 'self' },
  googleAppsAdminStatus: { build: c => c.get('/api/admin/google-apps'), scope: 'byLevel' },
  setGoogleAppClient: { build: c => c.put('/api/admin/google-apps/gmail/client', { clientId: 'matrix-client', clientSecret: 'matrix-secret' }), scope: 'byLevel' },
  setGoogleAppMembers: { build: c => c.put('/api/admin/google-apps/gmail/members', { on: true }), scope: 'byLevel' },
  googleOwnApp: { build: c => c.get('/api/admin/google/own-app'), scope: 'byLevel' },
  setGoogleOwnApp: { build: c => c.put('/api/admin/google/own-app', { clientId: 'matrix-client', clientSecret: 'matrix-secret' }), scope: 'byLevel' },
  removeGoogleOwnApp: { build: c => c.del('/api/admin/google/own-app'), scope: 'byLevel' },
  // the account shared with the team (QA TC-198): owners and admins only; its sign-in is bound to the admin's session
  authorizeGoogleAppTeam: { build: c => c.post('/api/admin/google-apps/gmail/team/authorize', {}), scope: 'byLevel' },
  googleAppTeamFlow: { build: c => c.get('/api/admin/google-apps/gmail/team/flows/00000000-0000-7000-8000-000000000000'), scope: 'nobody' },
  cancelGoogleAppTeamFlow: { build: c => c.del('/api/admin/google-apps/gmail/team/flows/00000000-0000-7000-8000-000000000000'), scope: 'byLevel' },
  completeGoogleAppTeamFlow: { build: c => c.post('/api/admin/google-apps/gmail/team/flows/00000000-0000-7000-8000-000000000000/complete', {}), scope: 'byLevel' },
  setGoogleAppTeam: { build: c => c.put('/api/admin/google-apps/gmail/team', { access: { everyone: false, groups: [], users: [] } }), scope: 'byLevel' },
  removeGoogleAppTeam: { build: c => c.del('/api/admin/google-apps/gmail/team?id=00000000-0000-7000-8000-000000000000'), scope: 'byLevel' },
  // a member's ask to add an app (routes/google-apps.ts): one's own only; owners and admins set it up themselves (403)
  myServiceRequests: { build: c => c.get('/api/integrations/service-requests?userId=alice'), scope: 'self' },
  askService: { build: c => c.post('/api/integrations/service-requests?userId=alice', { service: 'google-drive' }), scope: 'members' },
  // QA TC-133: taking one's own request back (anyone signed in; one's own only), the admins' list and dismiss
  withdrawService: { build: c => c.del('/api/integrations/service-requests/notion?userId=alice'), scope: 'self' },
  teamServiceRequests: { build: c => c.get('/api/admin/service-requests'), scope: 'byLevel' },
  dismissServiceRequests: { build: c => c.post('/api/admin/service-requests/notion/dismiss', {}), scope: 'byLevel' },
  listDriveShares: { build: c => c.get('/api/admin/google-drive/shares'), scope: 'byLevel' },
  authorizeDriveShare: { build: c => c.post('/api/admin/google-drive/shares/authorize', {}), scope: 'byLevel' },
  completeDriveShareFlow: { build: c => c.post('/api/admin/google-drive/shares/flows/00000000-0000-7000-8000-000000000000/complete', {}), scope: 'byLevel' },
  driveShareFolders: { allowNotFound: true, build: c => c.get('/api/admin/google-drive/shares/00000000-0000-7000-8000-000000000000/folders'), scope: 'byLevel' },
  updateDriveShare: { build: c => c.patch('/api/admin/google-drive/shares/00000000-0000-7000-8000-000000000000', { name: 'Matrix Drive' }), scope: 'byLevel' },
  stopDriveShare: { build: c => c.del('/api/admin/google-drive/shares/00000000-0000-7000-8000-000000000000'), scope: 'byLevel' },
}
// Callback state/session binding is exercised by c-drive-oauth and p4-route-access (static HTML never reflects input).
// GO_PATH (the desktop app's page before Google, google-drive/app-return.ts) takes no session and grants nothing: it only
// names the flow's person for its key. c-drive-app-return covers it and the attacks on the code that follows.
// GOOGLE_BROKER_KEY_PATH (google-drive/broker.ts self-registration) takes no session on purpose: the hosting service
// fetches it. It answers only the relay team PUBLIC key, and only on a server that registers itself (404 otherwise);
// c-drive-broker covers both.
export const P4_RAW_COVERED = ['RAW GET CALLBACK_PATH', 'RAW GET GO_PATH', 'RAW GET GOOGLE_BROKER_KEY_PATH']
