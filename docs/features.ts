// The feature map (docs/FEATURES.md): the product's features, each claiming the API endpoints (shared/src/api) and web
// screens (web/src/App.tsx routes, Settings sections, Admin pages) that make it. The units are read from the code; only
// this grouping is kept by hand. `bun run features:check` fails when an endpoint or a screen belongs to no feature, or a
// pattern here claims nothing.
//
// IDs are stable: QA rows in the QA sheet name them (its "Feature ID" column). Never rename or reuse an ID; add a new one.
// Patterns: an exact endpoint name / screen path, or `*` for any run of characters ("*Room*", "/admin/system/*").
// An endpoint may belong to more than one feature. `manual: true`: a feature with no endpoint or screen of its own (the
// desktop and phone apps, installs, releases), judged by QA rows only.

export type FeatureArea =
  | 'Sign-in & account'
  | 'AI chat'
  | 'Projects'
  | 'Files'
  | 'Rooms'
  | 'Skills'
  | 'Scheduled tasks'
  | 'Connections'
  | 'Onboarding'
  | 'Home'
  | 'Settings'
  | 'Admin'
  | 'System'
  | 'Apps & hosting'

export interface Feature {
  id: string
  name: string
  area: FeatureArea
  endpoints?: string[]
  screens?: string[]
  manual?: true
}

export const FEATURES: Feature[] = [
  // ---------------- Sign-in & account ----------------
  { id: 'auth.setup', name: 'First-run setup: make the team and its owner', area: 'Sign-in & account', endpoints: ['setupStatus', 'setup'], screens: ['/setup'] },
  { id: 'auth.signin', name: 'Sign in and sign out', area: 'Sign-in & account', endpoints: ['login', 'logout', 'me', 'health'], screens: ['/login'] },
  { id: 'auth.password', name: 'Change password (also a forced temporary one)', area: 'Sign-in & account', endpoints: ['changePassword'], screens: ['/password', '/settings/security/password'] },
  { id: 'auth.app-signin', name: 'Continue in the desktop app after setup, signed in with a one-time code', area: 'Sign-in & account', endpoints: ['appSignIn', 'redeemAppSignIn'], screens: ['/joined', '/open-app', '/app-signin', '/connect-app'] },
  { id: 'auth.setup-console', name: 'A hosted team made from the desktop app: its owner from the hosting console\'s sign-in', area: 'Sign-in & account', endpoints: ['setupConsolePreview', 'setupConsole'], screens: ['/app-setup'] },
  { id: 'auth.google', name: 'Sign in with Google: connect a Google account with the password, then sign in with it', area: 'Sign-in & account', endpoints: ['startGoogleSignIn', 'redeemGoogleSignIn', 'myGoogle', 'connectGoogle', 'disconnectGoogle'], screens: ['/login/google'] },
  { id: 'auth.google-signup', name: 'Sign up with Google: the first owner, invited people and team links make their account with Google, no password', area: 'Sign-in & account', endpoints: ['startGoogleSetup', 'startGoogleInvite', 'startGoogleJoin'], screens: ['/invite'] },
  { id: 'auth.google-reauth', name: 'Accounts without a password (made with Google): confirm with Google where others type their password again, and set a first password', area: 'Sign-in & account', endpoints: ['startGoogleReauth', 'googleReauthState', 'setPassword'], screens: ['/settings/security', '/settings/security/password'] },
  { id: 'auth.reset', name: 'Password reset link', area: 'Sign-in & account', endpoints: ['passwordResetInfo', 'completePasswordReset'], screens: ['/reset-password/:token'] },
  { id: 'auth.invite', name: 'Accept an invite', area: 'Sign-in & account', endpoints: ['inviteInfo', 'acceptInvite'], screens: ['/invite/:token'] },
  { id: 'auth.team-link', name: 'Join with the team link', area: 'Sign-in & account', endpoints: ['teamLinkInfo', 'joinTeamLink', '*TeamLink'], screens: ['/join'] },
  { id: 'auth.admin-mfa', name: 'Two-step verification for the admin pages: owners and admins confirm with an authenticator app (TOTP, recovery codes) or Google 2-Step Verification (id_token amr) when they open the administrative interface, never at sign-in; devices remembered for 30 days from the check that trusted them; manage methods in Settings › Two-step verification', area: 'Sign-in & account', endpoints: ['startMfaEnrolment', 'confirmMfaEnrolment', 'verifyMfa', 'renewMfaRecoveryCodes', 'removeMfaAuthenticator', 'startGoogleStepUp', 'resetUserMfa', 'myTrustedDevices', 'forgetTrustedDevices'], screens: ['/mfa'] },
  { id: 'auth.admin-mfa-passkey', name: 'Passkeys for the admin step-up (web app): owners and admins add a passkey (Touch ID, Face ID, Windows Hello, a phone by QR code or a security key) from the first-time card or Settings › Security and confirm it is them with it; one per device, made for the team address, a copied one blocked by its counter', area: 'Sign-in & account', endpoints: ['startPasskeyRegistration', 'finishPasskeyRegistration', 'startPasskeyCheck', 'verifyPasskey', 'myPasskeys', 'removePasskey'], screens: ['/settings/security'] },
  { id: 'auth.admin-mfa-sms', name: 'Text messages for the admin step-up (hosted servers only): owners and admins pick their country and add a mobile number with a consent line; when they ask, Google texts and checks the code in the hosting service\'s phone-check page framed in the app, and the team server checks the result; shown as its last 4 digits; paused without lockout', area: 'Sign-in & account', endpoints: ['startSmsEnrolment', 'confirmSmsEnrolment', 'sendSmsCode', 'verifySms', 'removeSms'], screens: ['/settings/security'] },
  { id: 'auth.devices', name: 'Signed-in devices', area: 'Sign-in & account', endpoints: ['mySessions', 'revokeMySession'], screens: ['/settings/security', '/settings/security/devices'] },
  { id: 'account.profile', name: 'Profile, photo and language', area: 'Sign-in & account', endpoints: ['updateMe', 'updateMyProfile', 'putMyAvatar', 'deleteMyAvatar', 'personAvatar'], screens: ['/settings/profile'] },
  { id: 'account.appearance', name: '화면: theme picture cards, text size and chat width (saved to the account)', area: 'Sign-in & account', endpoints: ['updateMe'], screens: ['/settings/appearance'] },
  { id: 'account.status', name: 'Status message (no away since Phase 1b: setMyAway stays for older apps)', area: 'Sign-in & account', endpoints: ['setMyStatus', 'clearMyStatus', 'setMyAway'] },
  { id: 'account.deletion', name: 'Account deletion', area: 'Sign-in & account', endpoints: ['myDeletionRequest', 'requestAccountDeletion', 'cancelAccountDeletion'], screens: ['/settings/account/delete'] },
  { id: 'account.usage', name: 'My own AI usage', area: 'Sign-in & account', endpoints: ['myUsage'], screens: ['/settings/usage'] },
  { id: 'people.directory', name: 'People of the team', area: 'Sign-in & account', endpoints: ['listPeople'] },

  // ---------------- AI chat ----------------
  { id: 'chat.conversation', name: 'Chat with the AI: send, stream, stop', area: 'AI chat', endpoints: ['createChat', 'getChat', 'listMessages', 'sendMessage', 'putChatWaiting', 'listQueued', 'addQueued', 'editQueued', 'removeQueued', 'sendQueuedNow', 'queueEditing', 'queueStopSends', 'stop', 'getChatQueue', 'markChatSeen'], screens: ['/c/:chatId'] },
  { id: 'chat.list', name: 'Chat history: rename, pin, delete, restore', area: 'AI chat', endpoints: ['listChats', 'listChatGroups', 'updateChat', 'deleteChat', 'restoreChat', 'pinChat', 'unpinChat'], screens: ['/trash'] },
  { id: 'chat.list-folders', name: 'List folders: my own folders for AI chats, and my sidebar sections for conversations', area: 'AI chat', endpoints: ['*NavFolder*', 'setChatFolder', 'setRoomFolder'] },
  { id: 'rooms.categories', name: 'Conversation categories (team-wide, made by admins): no longer shown in the app since sidebar sections; kept on the server until a cleanup', area: 'AI chat', endpoints: ['*RoomCategor*', 'setRoomCategory'] },
  { id: 'chat.edit-regenerate', name: 'Edit a question, regenerate, answer branches', area: 'AI chat', endpoints: ['editMessage', 'regenerate', 'selectBranch'] },
  { id: 'chat.cards', name: 'AI questions, confirmations and connect cards in a turn', area: 'AI chat', endpoints: ['listTurnRequests', 'answerTurn', 'connectTurn', 'turnRequestDetail'] },
  { id: 'chat.sources', name: 'Answer sources', area: 'AI chat', endpoints: ['messageSources'] },
  { id: 'chat.answer-undo', name: 'Undo under an answer (memories, skills, items put in the trash); the answer then says Undone', area: 'AI chat', endpoints: ['markStepsUndone'] },
  { id: 'chat.share', name: 'Share a chat (with its project, or with chosen people and groups) or an answer to a room; continue a chat (shared or mine) in a new chat only I see, under it in my history', area: 'AI chat', endpoints: ['shareChat', 'forkChat', 'shareAnswerToRoom', 'getChatAudience', 'putChatAudience', 'previewChatAudience', 'hideChat', 'unhideChat', 'leaveChat', 'userSharedChats', 'chatFile', 'linkAccess', 'requestLinkAccess', 'answerAccessRequest', 'chatFileAccess', 'requestChatFile', 'chatFileVersions', 'saveChatFile', 'restoreChatFileVersion'] },
  { id: 'chat.threads', name: 'Threads on AI answers in shared chats (read-only since shared chats are group chats: old ones stay readable; the AI reads them when asked)', area: 'AI chat', endpoints: ['listChatThread', 'sendChatThreadReply', 'deleteChatThreadReply', 'markChatThreadRead'], screens: ['/c/:chatId/t/:messageId'] },
  { id: 'chat.message-notices', name: 'New messages in a shared chat tell the others by each person\'s level (all messages, mentions only or off, as rooms: unread number, push, desktop), @mentions in the main box', area: 'AI chat', endpoints: ['muteChat', 'unmuteChat', 'setChatNotifyLevel', 'chatMentionPeople'], screens: ['/c/:chatId/m/:target', '/c/:chatId/p/:people'] },
  { id: 'chat.people-messages', name: 'A shared chat as a group chat with Trina: people messages (no turn), quote replies, edit and delete; the work card says who has it open now', area: 'AI chat', endpoints: ['listPeopleMessages', 'sendPeopleMessage', 'editPeopleMessage', 'deletePeopleMessage', 'chatWatchers', 'readComments'], screens: ['/c/:chatId'] },
  { id: 'chat.engine', name: 'Pick the AI engine and model', area: 'AI chat', endpoints: ['chatEngines'] },
  { id: 'chat.artifacts', name: 'Artifacts made in a chat (pages, documents)', area: 'AI chat', endpoints: ['listChatArtifacts', 'getArtifact', 'restoreArtifact'] },
  { id: 'chat.artifacts-drive', name: 'Free-form artifacts in Drive: a chat page saved to Drive (Save to Drive) becomes a free-form artifact with its link, sharing and versions', area: 'AI chat', endpoints: ['saveArtifactToDrive'] },
  { id: 'chat.artifact-docs', name: 'Artifacts from templates (slides, documents, dashboards) full screen: pages, versions, history, restore, download as PowerPoint and PDF; the chat card; dashboards bound to a sheet in Drive, drawn with each viewer\'s fresh values (Refresh)', area: 'AI chat', endpoints: ['getArtifactDoc', 'listArtifactDocVersions', 'getArtifactDocPages', 'exportArtifactDoc', 'restoreArtifactDoc', 'listChatArtifactDocs'], screens: ['/a/:id'] },
  { id: 'chat.artifact-docs-share', name: 'Share an artifact with view or edit per person or group (its file\'s Share), its link page with Request access, and Make a copy', area: 'AI chat', endpoints: ['copyArtifactDoc', 'requestArtifactDocAccess'] },
  { id: 'chat.artifact-docs-templates', name: 'Save an artifact as a team template (a member proposes, an owner or admin publishes); the team\'s templates in the AI\'s list and the chat\'s template picker; Admin › Brand › Templates (publish, rename, hide, delete)', area: 'AI chat', endpoints: ['saveArtifactDocTemplate', 'listTeamTemplates', 'listAdminTeamTemplates', 'patchAdminTeamTemplate', 'publishAdminTeamTemplate', 'previewAdminTeamTemplate', 'deleteAdminTeamTemplate'] },
  { id: 'chat.artifact-docs-edit', name: 'Ask the AI to change an artifact from its viewer (the request box): one at a time with a queue, run with the asker\'s own rights', area: 'AI chat', endpoints: ['startArtifactDocEdit', 'listArtifactDocEdits'] },
  { id: 'chat.artifact-docs-direct-edit', name: 'Edit a document artifact\'s text yourself in its viewer (headings, paragraphs, lists, table cells, callouts): each Save is a new version, checked like an AI edit; AI edits wait while you type', area: 'AI chat', endpoints: ['getArtifactDocText', 'saveArtifactDocText', 'holdArtifactDocText', 'releaseArtifactDocText'] },
  { id: 'chat.artifact-docs-comments', name: 'Comments on an artifact in its viewer: on a slide or a block, @mentions of people who can open it, resolve and reopen, and an editor\'s Apply with AI', area: 'AI chat', endpoints: ['listArtifactDocComments', 'postArtifactDocComment', 'resolveArtifactDocComment', 'deleteArtifactDocComment', 'applyArtifactDocComment', 'listArtifactDocCommentPeople'] },
  { id: 'chat.decks', name: 'Intro decks (slides, PPTX, PDF)', area: 'AI chat', endpoints: ['*IntroDeck*', 'listDeckBuilds', 'deckBuildSlide'] },
  { id: 'chat.promo-video', name: 'Promo videos (MP4)', area: 'AI chat', endpoints: ['*PromoVideo'] },
  { id: 'chat.voice', name: 'Voice input and recordings to text', area: 'AI chat', endpoints: ['transcribe', 'transcribePiece', 'getJob', 'cancelJob'] },
  { id: 'chat.browser', name: 'The AI uses the browser (desktop app)', area: 'AI chat', endpoints: ['pollCalls', 'postResult', 'wsFrame', 'browserUpload', 'terminalFileOut', 'terminalVerdict'], screens: ['/settings/browser'] },
  { id: 'chat.chrome-browser', name: 'The AI uses the person\'s own browser profiles (Chrome, Edge, Brave extension)', area: 'AI chat', endpoints: ['chromeLinks', 'chromeSetAllProfiles', 'chromeUnlink', 'chromeUpdateLink', 'chromePair', 'chromeRedeem', 'chromeUpload', 'chromeFrame', 'chromePanelSession', 'browserAsk', 'browserAskDecide'], screens: ['/connect-chrome', '/connect-chrome/done', '/browser-ask/:id'] },
  { id: 'chat.web-access', name: 'Allow all websites for the AI', area: 'AI chat', endpoints: ['setMyWebAccess'] },
  { id: 'chat.memory', name: 'What the AI remembers about me', area: 'AI chat', endpoints: ['*Memor*'], screens: ['/settings/memory'] },
  { id: 'chat.allowances', name: 'What I allowed the AI in advance', area: 'AI chat', endpoints: ['*AiAllowance*', 'getAutoMode', 'setAutoMode'], screens: ['/settings/allowances'] },
  { id: 'chat.ai-access', name: 'Can I use AI now: ask the owner, AI not ready', area: 'AI chat', endpoints: ['getAiAccess', 'requestAiAccess', 'tellAiNotReady'] },

  // ---------------- Projects ----------------
  { id: 'projects.list', name: 'Projects list and new project', area: 'Projects', endpoints: ['listProjects', 'createProject', 'previewProjectAccess'], screens: ['/projects'] },
  { id: 'projects.home', name: 'A project: its chats, files, rename, delete, restore', area: 'Projects', endpoints: ['getProject', 'updateProject', 'deleteProject', 'restoreProject'], screens: ['/projects/:projectId', '/projects/:projectId/files'] },
  { id: 'projects.brand', name: "A project's own brand kit (a client's colours): its members read it, its creator and admins change it; its artifacts are drawn with it", area: 'Projects', endpoints: ['getProjectBrand', 'putProjectBrand', 'putProjectBrandLogo', 'deleteProjectBrandLogo', 'getProjectBrandLogo'], screens: ['/projects/:projectId/brand'] },
  { id: 'projects.members', name: 'Who is in a project', area: 'Projects', endpoints: ['getProjectAccess', 'getProjectPeople', 'putProjectParticipants', 'shareProject', 'leaveProject', 'wideningAnswers'] },
  { id: 'projects.update-notice', name: 'Projects become members-only (0.5 update notice)', area: 'Projects', endpoints: ['*ProjectsUpdateNotice'] },
  { id: 'projects.dev-env', name: 'Dev environment of a project', area: 'Projects', endpoints: ['devEnv', 'devEnvStop', 'devEnvRunStop', 'devEnvActivity', 'myDevEnvRuns', 'stopMyDevEnvRun', 'previewMyDevEnvRun'] },
  { id: 'projects.folder-sync', name: 'A project folder on a computer kept in step with the team folder (desktop app), with a hidden whole-project history on the team server', area: 'Projects', endpoints: ['syncLink', 'syncChanges', 'syncSend'] },
  { id: 'projects.folder-history', name: 'A synced folder\'s whole-folder Version history on the Files screen: restore the folder to a point, start the history again', area: 'Projects', endpoints: ['syncFolders', 'syncHistory', 'syncPoint', 'syncRestore', 'syncRestart'] },
  { id: 'projects.folder-sync-github', name: 'A project folder kept in step by a GitHub repository instead (desktop app): pick it from your own GitHub connection, clone it yourself; an admin can reset it', area: 'Projects', endpoints: ['syncMode', 'syncGitHubRepos', 'setSyncGitHub', 'resetSyncGitHub'] },
  { id: 'projects.dev-env-sites', name: 'Dev environment sites and full internet', area: 'Projects', endpoints: ['myDevEnvSites', 'removeMyDevEnvSite', 'setMyDevEnvFullInternet'], screens: ['/settings/dev-env-sites'] },

  // ---------------- Files ----------------
  { id: 'files.browse', name: 'Team folder: browse folders', area: 'Files', endpoints: ['tree', 'folderAudience'], screens: ['/files'] },
  { id: 'files.grid', name: 'Files as a grid of cards: picture thumbnails, type tiles, list or grid per place', area: 'Files', endpoints: ['thumb'], screens: ['/files'] },
  { id: 'files.view', name: 'Open and preview a file (PDF, Office, HWP)', area: 'Files', endpoints: ['content', 'preview', 'hwpPreview', 'download'], screens: ['/files/view'] },
  { id: 'files.edit', name: 'Edit and save a text file; HTML to PDF', area: 'Files', endpoints: ['saveContent', 'saveHtmlPdf', 'downloadHtmlPdf'] },
  { id: 'files.upload', name: 'Upload files (also large, in pieces)', area: 'Files', endpoints: ['upload', '*UploadSession', 'uploadChunk', 'namesTaken'] },
  { id: 'files.organize', name: 'New folder, move, copy, delete', area: 'Files', endpoints: ['mkdir', 'move', 'copy', 'remove', 'moveSuggestions', 'dismissMoveSuggestion', 'moved'] },
  { id: 'files.versions', name: 'File history and restore a version', area: 'Files', endpoints: ['history', 'versionDownload', 'restoreVersion'] },
  { id: 'files.trash', name: 'Files trash', area: 'Files', endpoints: ['trash', 'restoreTrash', 'purgeTrash'] },
  { id: 'files.share-links', name: 'Share a file with chosen people; its link and Ask for access', area: 'Files', endpoints: ['fileLink', 'fileShares', 'putFileShares', 'shareCards', 'shareFilesBatch', 'sharedBatch', 'sharedFile', 'sharedFileDownload', 'requestFileAccess', 'askFileShareFor', 'answerFileRequest', 'fileSharesCount', 'removeAllFileShares', 'runShareFix', 'grantedFileLink', 'roomFileAccess', 'requestRoomFile'], screens: ['/f/:id', '/f/batch/:id'] },
  { id: 'files.shared-with-me', name: 'Files shared with me', area: 'Files', endpoints: ['sharedWithMe'] },
  { id: 'files.folder-share', name: 'Share a folder in My files (view only); the folder link page; Undo', area: 'Files', endpoints: ['undoFileShares', 'takeBackFileShares', 'sharedFolderList', 'sharedFolderEntry'] },
  { id: 'files.search', name: 'Find files and search inside them; recent files', area: 'Files', endpoints: ['findFiles', 'searchFileContents', 'recentFiles'] },
  { id: 'files.attach', name: 'Attach files to a chat', area: 'Files', endpoints: ['uploadAttachment', 'attachmentThumbnail', 'attachTeamFile', 'discardAttachment'] },
  { id: 'files.file-list', name: 'File list (what each file is)', area: 'Files', endpoints: ['fileListStatus', 'runFileList'], screens: ['/admin/settings/file-list'] },
  { id: 'files.connected', name: 'Connected folders', area: 'Files', endpoints: ['*Connected'], screens: ['/admin/system/connected'] },

  // ---------------- Rooms ----------------
  { id: 'rooms.list', name: 'Conversations list, new room, DM and group chat', area: 'Rooms', endpoints: ['listRooms', 'createRoom'], screens: ['/rooms'] },
  { id: 'rooms.messages', name: 'Room messages: send, edit, delete, read', area: 'Rooms', endpoints: ['getRoom', 'listRoomMessages', 'sendRoomMessage', 'editRoomMessage', 'deleteRoomMessage', 'markRoomRead'], screens: ['/rooms/:roomId'] },
  { id: 'rooms.threads', name: 'Thread replies in a room', area: 'Rooms', endpoints: ['listRoomThread', 'markRoomThreadRead'], screens: ['/rooms/:roomId/t/:messageId', '/rooms/:roomId/m/:target', '/rooms/:roomId/t/:messageId/m/:target'] },
  { id: 'rooms.reactions', name: 'Reactions', area: 'Rooms', endpoints: ['reactRoomMessage'] },
  { id: 'rooms.message-links', name: 'Message links: Copy link, previews, Show message, remove preview', area: 'Rooms', endpoints: ['roomMessageLinkAudience', 'hideRoomLinkPreview'] },
  { id: 'rooms.app-link-names', name: 'Links to chats, projects, files and conversations show their names', area: 'Rooms', endpoints: ['linkNames'] },
  { id: 'rooms.members', name: 'Room members: invite, remove, leave, rename', area: 'Rooms', endpoints: ['updateRoom', 'listRoomMembers', 'inviteRoomMembers', 'removeRoomMember', 'leaveRoom'] },
  { id: 'rooms.hide-pin', name: 'Hide and pin conversations', area: 'Rooms', endpoints: ['setRoomHidden', 'pinRoom', 'unpinRoom'] },
  { id: 'rooms.files', name: 'Files in a room', area: 'Rooms', endpoints: ['uploadRoomFile', 'attachRoomTeamFile', 'roomFile', 'roomFileHwpPreview', 'roomSavedFiles', 'roomSavePlan', 'saveRoomFilesToTeam'] },
  { id: 'rooms.project-link', name: 'A private channel linked to a team project (retired in 0.5.22: the endpoints answer 410)', area: 'Rooms', endpoints: ['linkRoomProject', 'unlinkRoomProject', 'createProjectChannel', 'undoRoomSave'] },
  { id: 'rooms.project-room', name: 'A team project\'s own chat room (its people are the project\'s people)', area: 'Rooms', endpoints: ['openProjectRoom'] },
  { id: 'rooms.make-project', name: 'Make a conversation a project (its members become the project\'s people, its files move to the project)', area: 'Rooms', endpoints: ['makeProjectInfo', 'makeProject'] },
  { id: 'rooms.search', name: 'Search messages and files of rooms', area: 'Rooms', endpoints: ['searchRoomMessages', 'searchRoomFiles'] },
  { id: 'rooms.sent-files', name: 'Files you sent: my own files in rooms, largest first, delete', area: 'Rooms', endpoints: ['listMyRoomFiles'], screens: ['/sent-files'] },
  { id: 'rooms.files-list', name: 'A room\'s Files list, and recent room files in search', area: 'Rooms', endpoints: ['listRoomFiles', 'recentRoomFiles'] },
  { id: 'rooms.activity', name: 'Activity: mentions and thread replies', area: 'Rooms', screens: ['/activity', '/activity/:noticeId'] },
  { id: 'rooms.apps', name: 'Apps posting in rooms (Sentry, GitHub, Google Forms, Notion, Typeform, Tally, Jotform, Stripe, Shopify, Zendesk, Jira, HubSpot; more services: Toss Payments, Channel Talk, PortOne; other services in Slack, Discord or JANDI format; Email: forwarded mail as cards, off until an admin turns it on; added from a conversation menu or from "Add to a conversation" in Connectors)', area: 'Rooms', endpoints: ['listRoomApps', 'createRoomApp', 'getRoomAppAddress', 'updateRoomApp', 'setRoomAppSecret', 'rotateRoomApp', 'resumeRoomApp', 'exampleRoomApp', 'deleteRoomApp', 'putRoomAppIcon', 'setRoomAppEmoji', 'deleteRoomAppIcon', 'roomAppIcon'], screens: ['/rooms/:roomId'] },

  // ---------------- Skills ----------------
  { id: 'skills.list', name: 'Skills page: my, group and team skills', area: 'Skills', endpoints: ['listSkills', 'listSkillIssues', 'skillsOverview'], screens: ['/skills'] },
  { id: 'skills.move', name: 'Move a skill to another level', area: 'Skills', endpoints: ['skillMoveOptions', 'moveSkill'] },
  { id: 'skills.suggestions', name: 'Suggest a skill; managers approve or reject; a skill the AI kept on its own offered to the team once ("Suggest to team")', area: 'Skills', endpoints: ['*SkillSuggestion*', 'contributeSkills', 'setStepTeamOffer'] },
  { id: 'skills.edits-versions', name: 'Suggest an edit to a team skill; skill versions with a what-changed line and restore', area: 'Skills', endpoints: ['suggestionAsEdit', 'skillVersions', 'skillVersionDiff', 'setSkillVersionNote', 'restoreSkillVersion', 'skillEditDraft', 'saveSkillEdit', 'suggestSkillEdit'] },
  { id: 'skills.managers', name: 'Skill managers and skill change log', area: 'Skills', endpoints: ['listSkillChanges', 'listSkillManagers', 'setSkillManager'] },
  { id: 'skills.share', name: 'Bring my own skills to the team', area: 'Skills', endpoints: ['*SkillShare*', 'startSkillMerge'], screens: ['/skills/share/:id'] },
  { id: 'skills.packs', name: 'Ready-made skills catalog', area: 'Skills', endpoints: ['listSkillPacks', 'installSkillPack'] },
  { id: 'skills.draft', name: 'Make a team skill from a chat', area: 'Skills', endpoints: ['startSkillDraft', 'getSkillDraft', 'saveSkillDraft'] },
  { id: 'skills.draft-from-form', name: 'Make a team skill from a form file', area: 'Skills', endpoints: ['startFormSkillDraft'] },

  // ---------------- Scheduled tasks ----------------
  { id: 'schedules.tasks', name: 'Scheduled tasks: list, edit, run now, run history, delete', area: 'Scheduled tasks', endpoints: ['listSchedules', 'updateSchedule', 'runScheduleNow', 'listScheduleRuns', 'scheduleEditCard', 'editSchedule', 'deleteSchedule'], screens: ['/scheduled', '/scheduled/:id'] },
  { id: 'schedules.templates', name: 'Scheduled task templates', area: 'Scheduled tasks', endpoints: ['listScheduleTemplates', 'createScheduleFromTemplate'] },
  { id: 'schedules.review', name: 'Review a paused scheduled task', area: 'Scheduled tasks', endpoints: ['getScheduleReview', 'confirmScheduleReview', 'listSchedulesAwaitingReview'] },

  // ---------------- Connections ----------------
  { id: 'connectors.mine', name: 'My connectors (MCP services)', area: 'Connections', endpoints: ['listIntegrations', 'createIntegration', 'updateIntegration', 'deleteIntegration', 'refreshIntegration', 'authorizeIntegration', 'integrationFlow', 'cancelIntegrationFlow', 'setIntegrationTool', 'integrationIcon', 'putIntegrationIcon', 'deleteIntegrationIcon', 'stopAlwaysAllow', 'githubReach', 'createLocalIntegration', 'updateLocalIntegration', 'pollLocalCalls', 'postLocalResult', 'programsReady', 'createProgramIntegration', 'integrationProgram', 'controlIntegrationProgram'], screens: ['/settings/connectors', '/settings/connectors/:id', '/settings/connectors/mcp/:integrationId'] },
  { id: 'connectors.team', name: 'Team connectors (Admin › Connected apps)', area: 'Connections', endpoints: ['listTeamIntegrations', 'createTeamIntegration'], screens: ['/admin/connectors', '/admin/connectors/:id', '/admin/connectors/mcp/:id'] },
  { id: 'connectors.team-cli', name: 'Team CLI tools (Admin › Connected apps › CLI tools; read-only list in Settings › Connectors)', area: 'Connections', endpoints: ['*TeamCli*', 'teamCliTools'] },
  { id: 'connectors.requests', name: 'Admin asks a member to connect a service', area: 'Connections', endpoints: ['*IntegrationRequest*'] },
  { id: 'connectors.templates', name: 'Shared connector templates', area: 'Connections', endpoints: ['*IntegrationTemplate*'] },
  { id: 'connectors.service-requests', name: 'Member asks the team for an app', area: 'Connections', endpoints: ['myServiceRequests', 'askService', 'withdrawService', 'teamServiceRequests', 'dismissServiceRequests'] },
  { id: 'connectors.google-drive', name: 'Google Drive connection and team shares', area: 'Connections', endpoints: ['*Drive*', 'drive*'] },
  { id: 'connectors.google-apps', name: 'Gmail, Calendar and other Google apps', area: 'Connections', endpoints: ['*GoogleApp*', 'googleApp*'] },
  { id: 'connectors.google-own-app', name: "The company's own Google app for all Google apps", area: 'Connections', endpoints: ['*GoogleOwnApp*', 'googleOwnApp'] },
  { id: 'connectors.slack', name: 'Slack connector and linking my Slack', area: 'Connections', endpoints: ['*Slack*', 'slack*'], screens: ['/slack/*'] },
  { id: 'connectors.ai-apps', name: 'Outside AI apps (Claude etc.) use this server', area: 'Connections', endpoints: ['*RemoteConnector*'], screens: ['/connectors/authorize', '/settings/ai-apps', '/admin/ai-apps'] },
  { id: 'connectors.company-agent', name: 'Outside AI apps ask the team\'s AI (company agent, off by default)', area: 'Connections', endpoints: ['*CompanyAgent*'], screens: ['/admin/company-agent'] },
  { id: 'providers.mine', name: 'My own AI accounts (Claude, Codex sign-in)', area: 'Connections', endpoints: ['myCredentials', 'createMyCredential', 'deleteMyCredential', '*MyCredentialLogin*', 'myCredentialLoginSlot', 'sealingKey'], screens: ['/settings/providers'] },
  { id: 'providers.team', name: 'Team AI accounts and engines', area: 'Connections', endpoints: ['listCredentials', 'createCredential', 'updateCredential', 'replaceCredentialSecret', 'deleteCredential', 'checkCredential', 'startCredentialLogin', 'getCredentialLogin', 'cancelCredentialLogin', 'submitCredentialLoginCode', 'updateCredentialSettings', 'engines', 'getApiEngine', 'putApiEngine', 'updateEngines', 'checkEngine'], screens: ['/admin/providers', '/admin/providers/:id', '/admin/settings/ai'] },

  // ---------------- Onboarding ----------------
  { id: 'onboarding.welcome', name: 'Getting started steps (owner)', area: 'Onboarding', endpoints: ['getWelcome', 'updateWelcome', 'setupWelcomeTeam', 'welcomeBrand', 'welcomeBrandPreview', 'welcomeBrandPicture'], screens: ['/welcome'] },
  { id: 'onboarding.company-profile', name: 'Company profile', area: 'Onboarding', endpoints: ['getCompanyProfile', 'saveCompanyProfile', 'startProfileDraft', 'getProfileDraft'], screens: ['/admin/settings/company'] },
  { id: 'onboarding.team-files', name: 'Team files picked by the AI', area: 'Onboarding', endpoints: ['rankTeamFiles', 'teamFilesLanded'] },
  { id: 'onboarding.find-work-files', name: 'Find work files on this computer (desktop app), the AI\'s picks for my own folder', area: 'Onboarding', endpoints: ['rankOwnFiles', 'companyWords'] },
  { id: 'onboarding.organize-files', name: 'Folder plan for the files uploaded at setup', area: 'Onboarding', endpoints: ['startOrganize', 'organizeStatus', 'applyOrganize'] },
  { id: 'onboarding.goal', name: '7-day team goal', area: 'Onboarding', endpoints: ['getTeamGoal'] },
  { id: 'onboarding.suggestion', name: 'Suggestion under an answer', area: 'Onboarding', endpoints: ['getResultSuggestion', 'dismissSuggestion'] },
  { id: 'onboarding.member-welcome', name: 'Welcome card for an invited member', area: 'Onboarding', endpoints: ['getMemberWelcome', 'updateMemberWelcome'] },
  { id: 'onboarding.handover', name: 'Handover to a team lead', area: 'Onboarding', endpoints: ['handoverState', 'endPendingConnections', 'dismissLeadCard'] },
  { id: 'onboarding.demo', name: 'Demo mode', area: 'Onboarding', endpoints: ['demoInfo', 'demoSwitch', 'demoBuilderRoomTimes', 'demoBuilderWelcome', 'demoBuilderConnection', 'demoBuilderChatTurns', 'demoBuilderPeopleMessageTimes', 'demoBuilderFileTimes'] },

  // ---------------- Home ----------------
  { id: 'home.start', name: 'Home: prepared skills, frequent skills, often asked', area: 'Home', endpoints: ['skillExamples', 'popularSkills', 'oftenAsked'], screens: ['/', '/new'] },

  // ---------------- Settings ----------------
  { id: 'settings.list', name: 'Settings list and search', area: 'Settings', screens: ['/settings'] },
  { id: 'settings.notifications', name: 'Notifications and inbox', area: 'Settings', endpoints: ['*Notification*'], screens: ['/settings/notifications'] },
  { id: 'settings.push', name: 'Push notifications on phones and computers', area: 'Settings', endpoints: ['*Push*', 'reportMyComputer'] },
  { id: 'settings.problem-reports', name: 'Report a problem to the Trina AX team (Settings › Apps and about, 👎 under an answer)', area: 'Settings', endpoints: ['sendProblemReport'], screens: ['/settings/about'] },
  { id: 'settings.apps', name: 'Apps to install (Settings › Apps and about; /settings/apps opens it)', area: 'Settings', manual: true },
  { id: 'settings.about', name: 'Apps and about: the apps to install, then this app\'s version (Settings › Apps and about)', area: 'Settings', screens: ['/settings/about'] },

  // ---------------- Admin ----------------
  { id: 'admin.home', name: 'Admin home and owner checklist', area: 'Admin', endpoints: ['afterUpdateActions', 'dismissAfterUpdate', 'managedNotices', 'plan'], screens: ['/admin'] },
  { id: 'admin.members', name: 'Members: add, change role, remove, reset password', area: 'Admin', endpoints: ['listUsers', 'createUser', 'updateUser', 'deleteUser', 'resetPassword', 'createResetLink', 'transferOwnership'], screens: ['/admin/members', '/admin/members/:id'] },
  { id: 'admin.google-sign-in', name: "Sign-in methods: the password, Sign in with Google's switch, status, Workspace domains and Try it; who connected one, disconnecting a member's", area: 'Admin', endpoints: ['googleSignInAdminStatus', 'checkGoogleSignInDomains', 'tryGoogleSignIn', 'disconnectUserGoogle'], screens: ['/admin/sign-in'] },
  { id: 'admin.invites', name: 'Invites', area: 'Admin', endpoints: ['listInvites', 'createInvite', 'revokeInvite'] },
  { id: 'admin.guests', name: 'Guests', area: 'Admin', endpoints: ['createGuestInvite', 'guestInviteLimit', 'listGuestLinks', 'cancelGuestLink', 'renewGuestLink', 'convertGuest', 'updateGuestAi'] },
  { id: 'admin.groups', name: 'Groups', area: 'Admin', endpoints: ['listGroups', 'createGroup', 'updateGroup', 'deleteGroup', 'originCheck'], screens: ['/admin/groups', '/admin/groups/:id'] },
  { id: 'admin.folders', name: 'Folder permissions', area: 'Admin', endpoints: ['listFolders', 'createFolder', 'putFolderRules', 'deleteFolder', 'previewRules', 'explain*Access*', 'previewFolderEdit', 'folderAccessNotice', 'dismissFolderAccessNotice'], screens: ['/admin/folders'] },
  { id: 'admin.plugins', name: 'Plugins', area: 'Admin', endpoints: ['*Plugin*'], screens: ['/admin/plugins', '/admin/plugins/:id'] },
  { id: 'admin.usage', name: 'Team usage and AI limits', area: 'Admin', endpoints: ['usage', '*Budget*'], screens: ['/admin/usage', '/admin/settings/limits'] },
  { id: 'admin.audit', name: 'Activity log', area: 'Admin', endpoints: ['audit'], screens: ['/admin/audit', '/admin/audit/:id'] },
  { id: 'admin.team-settings', name: 'Team settings: name, icon, time, data, members AI', area: 'Admin', endpoints: ['settings', 'updateSettings', 'putTeamIcon', 'deleteTeamIcon', 'teamIconFromSite', 'teamIconSiteRun'], screens: ['/admin/settings', '/admin/settings/general', '/admin/settings/data', '/admin/settings/members'] },
  { id: 'admin.brand', name: 'Brand kit: logo, colours, font, theme and footer for slides, documents and dashboards; members read it and its tokens', area: 'Admin', endpoints: ['adminBrand', 'putAdminBrand', 'putAdminBrandLogo', 'deleteAdminBrandLogo', 'brand', 'brandLogo'], screens: ['/admin/brand'] },
  { id: 'admin.voice', name: 'Voice input settings', area: 'Admin', endpoints: ['speechHost', 'speechKey', 'setSpeechKey'], screens: ['/admin/settings/voice'] },
  { id: 'admin.dev-env', name: 'Dev environment for the team', area: 'Admin', endpoints: ['devEnvTeam', 'updateDevEnvTeam'], screens: ['/admin/settings/dev-env'] },

  // ---------------- System ----------------
  { id: 'system.storage', name: 'Storage use', area: 'System', endpoints: ['storage', 'askStorageCleanup'], screens: ['/admin/system', '/admin/system/storage'] },
  { id: 'system.updates', name: 'Server updates', area: 'System', endpoints: ['updateStatus', 'startUpdate', 'officeUpdateStatus', 'officeUpdateAction', 'officeClaudeMcpNotice'], screens: ['/admin/system/updates'] },
  { id: 'system.restart', name: 'Restart the AI or the app', area: 'System', endpoints: ['restartStatus', 'startRestart', 'restartNow', 'cancelRestart'], screens: ['/admin/system/health'] },
  { id: 'system.health', name: 'Health and diagnostics', area: 'System', endpoints: ['diagnostics'], screens: ['/admin/system/health'] },
  { id: 'system.connection', name: 'Team address and office network', area: 'System', endpoints: ['connection', 'updateConnection', 'connectInfo', 'lanFailure'], screens: ['/admin/system/connection'] },
  { id: 'system.backups', name: 'Backups and restore', area: 'System', endpoints: ['listBackups', 'startBackup', 'startRestore'], screens: ['/admin/system/backups'] },
  { id: 'system.export', name: 'Export the team data', area: 'System', endpoints: ['startExport'], screens: ['/admin/system/export'] },
  { id: 'settings.export', name: 'Export my own chats', area: 'Settings', endpoints: ['startMyExport', 'myExportDownload'], screens: ['/settings/export'] },

  // ---------------- Apps & hosting (no endpoint or screen of their own: QA rows only) ----------------
  { id: 'app.desktop-mac', name: 'Mac desktop app (window, menu bar, sign-in)', area: 'Apps & hosting', manual: true },
  { id: 'app.desktop-windows', name: 'Windows desktop app', area: 'Apps & hosting', manual: true },
  { id: 'app.desktop-updates', name: 'Desktop app updates', area: 'Apps & hosting', manual: true },
  { id: 'app.phone-ios', name: 'iPhone app', area: 'Apps & hosting', manual: true },
  { id: 'app.phone-android', name: 'Android app', area: 'Apps & hosting', manual: true },
  { id: 'app.store-listings', name: 'App Store, Play Store and Mac App Store listings', area: 'Apps & hosting', manual: true },
  { id: 'app.app-links', name: 'App links (open trina.app links in the app)', area: 'Apps & hosting', manual: true },
  { id: 'app.ai-file-access', name: 'AI file access on the computer (install, sandbox)', area: 'Apps & hosting', manual: true },
  { id: 'app.claude-sign-in', name: 'Claude Code / Codex sign-in on the server', area: 'Apps & hosting', manual: true },
  { id: 'hosting.cloud', name: 'Hosted teams (trina.app cloud)', area: 'Apps & hosting', manual: true },
  { id: 'hosting.self-install', name: 'Self-hosting: Linux, Docker and office Mac installs', area: 'Apps & hosting', manual: true },
  { id: 'hosting.relay', name: 'Relay (reach a team server from outside)', area: 'Apps & hosting', manual: true },
  { id: 'hosting.push-gateway', name: 'Push gateway', area: 'Apps & hosting', manual: true },
  { id: 'hosting.release', name: 'Releases and server update channel', area: 'Apps & hosting', manual: true },
  { id: 'security.prompt-injection', name: 'Prompt injection and safe operations', area: 'Apps & hosting', manual: true },
  { id: 'site.website-docs', name: 'Website and docs site', area: 'Apps & hosting', manual: true },
]
