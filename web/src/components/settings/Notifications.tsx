import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Bell } from 'lucide-react'
import { Link } from 'react-router-dom'
import { artifactDocUrl, fileBatchUrl, fileLinkUrl, isGoogleRequestable, type InboxNotification, type Locale, type NotificationPreferences } from '@mycel/shared/api'
import { api, API, errorText } from '../../lib/api'
import { connectionHref, connectorHref, CONNECTORS_HOME } from '../../lib/connectors'
import { firstRunText } from '../../lib/teamGoal'
import { formatDate, formatSize } from '../../lib/format'
import { useLocale, useT } from '../../i18n'
import { accessChanged, reloadAsked } from '../../store/live'
import { peekCached, rememberCached } from '../../store/listCache'
import { ErrorNote, Skeleton, Switch } from '../ui'
import { changeRoomSound, useRoomSoundOn } from '../../store/roomSound'
import { PushNotifications } from './PushNotifications'
import { DesktopNotifications } from './DesktopNotifications'
import { isDesktop } from '../../lib/desktop'
import { deletionDueText, deletionNoticeText } from './AccountDeletion'
import { PrefRow, PrefSection } from './PrefRows'
import { RoomNotifySettings } from './RoomNotifySettings'
import { PhoneGatewayRow } from './PhoneGatewayRow'
import { useMe } from '../../store/session'
import { canManage } from '../../lib/stepUp'
import { useFreeRoam } from '../../store/demo'
import { roomNoticeLink } from './RoomNoticeRow'
import { handoverNoticeNode } from '../handover/HandoverNotice'
import { isolate } from '../handover/isolate'
import { requestableName } from '../../lib/googleApps'
import { leaverNoticeLink, leaverNoticeText, pausedNoticeLink, pausedNoticeText } from '../rooms/apps/PausedNotice'

/** 작업·연결 알림: the server's switches for what is not a conversation (the rooms' are in RoomNotifySettings).
 * chatAnswers: a push when an answer in my own AI chat needs me (docs/DECISIONS.md "AI 답변 알림"); chatShares: a push
 * when someone shares a chat with me by name (docs/DECISIONS.md "Chats shared with me: a push that names the sharer";
 * a server from before it leaves it out: no row); fileShares: a push when someone shares a file with me by name or asks to
 * open a file I answer for (docs/decisions/20261116-file-share-push-gaps.md; an older server leaves it out: no row) */
const workKeys = ['chatAnswers', 'chatShares', 'fileShares', 'scheduleSuccess', 'scheduleFailure', 'connectionReconnect', 'skillSuggestions'] as const
/** a free-roam demo has no scheduled tasks (server/src/demo/guard.ts): their two switches would promise notices that
 * never come */
export const FREE_ROAM_HIDDEN_WORK_KEYS: ReadonlySet<string> = new Set(['scheduleSuccess', 'scheduleFailure'])

/** A conversation notice from a server that does not say where and why (RoomNoticeRow does), or one whose message I may
 * no longer read: who wrote it when the server still names them, no text. */
const roomText = (item: InboxNotification, t: ReturnType<typeof useT>) => {
  const from = item.room?.from
  if (item.code === 'room.mention') return from ? t('notifications.event.room.mentionNamed', { name: from }) : t('notifications.event.room.mention')
  return from ? t('notifications.event.room.dmNamed', { name: from }) : t('notifications.event.room.dm')
}

/** What an admin did to the team's AI (or to a member's own connection): the page knows these actions; one it does not
 * (a newer server) is a generic line rather than a missing text. */
const CREDENTIAL_ACTIONS = ['added', 'replaced', 'removed', 'disabled', 'reassigned', 'zero_limit', 'shared_on', 'engine', 'personal_disabled', 'personal_removed', 'personal_login_stopped', 'signin_google_connected', 'signin_google_replaced', 'signin_google_disconnected', 'signin_password_set', 'signin_mfa_enrolled', 'signin_mfa_codes_renewed', 'signin_mfa_reset', 'signin_mfa_app_removed', 'signin_mfa_failures', 'signin_sms_added', 'signin_sms_changed', 'signin_sms_removed', 'signin_passkey_added', 'signin_passkey_removed', 'signin_passkey_suspect'] as const
export const credentialChangeText = (c: NonNullable<InboxNotification['credentialChange']>, t: ReturnType<typeof useT>) =>
  (CREDENTIAL_ACTIONS as readonly string[]).includes(c.action)
    ? t(`notifications.credentialChange.${c.action as typeof CREDENTIAL_ACTIONS[number]}`, { who: c.who, subject: c.subject })
    : t('notifications.event.credential.change')

/** A suggestion to review opens in the review tab, an own result in "my suggestions" (the Skills screen checks access). */
/** A skill notice's link: a suggestion to review (a member's batch of skill folders: Skills › 검토 at that person,
 * docs/DECISIONS.md "MC"), or the result of one of mine. */
export const skillsLink = (item: Pick<InboxNotification, 'code' | 'sourceId' | 'contribution'>) =>
  `/skills?${item.code === 'skill.suggested' ? (item.contribution ? 'batch' : 'review') : 'mine'}=${encodeURIComponent(item.sourceId)}`

/** Settings › Connectors: a request opens as ?request=, a connection template (its notice, or a scheduled run that
 * needed it) opens its Connect as ?template=. */
export const integrationsLink = (item: Pick<InboxNotification, 'sourceId' | 'template' | 'needsKey'>) => {
  const template = item.template?.id ?? item.needsKey?.templateId
  return template ? `${CONNECTORS_HOME}?template=${encodeURIComponent(template)}` : `${CONNECTORS_HOME}?request=${encodeURIComponent(item.sourceId)}`
}

/** The text of a dev environment notice: the result in plain words (done, or not), with the chat it was asked in while
 * the person can open it. No job name, exit code, reason or log: the people reading it are not developers, and the log
 * stays in the chat for its AI. A notice of the removed box runner has no job: the generic text of its event. */
const devEnvText = (item: InboxNotification, t: ReturnType<typeof useT>, locale: Locale): ReactNode => {
  // a request whose jobs ended while its answer ran: how the answer ended (finished, or stopped and why), never "done"
  // for one step of it (server/src/devenv/jobs.ts tellHeldJobs)
  const request = item.devEnv?.request
  if (request) {
    if (request.outcome === 'done') return request.chatTitle ? isolate(locale, 'notifications.event.dev_env.jobDoneIn', { title: request.chatTitle }, ['title']) : t('notifications.event.dev_env.jobDone')
    const why = t(`notifications.event.dev_env.requestWhy.${request.reason ?? 'error'}`)
    return request.chatTitle ? isolate(locale, 'notifications.event.dev_env.requestStoppedIn', { title: request.chatTitle, why }, ['title']) : t('notifications.event.dev_env.requestStopped', { why })
  }
  const job = item.devEnv?.job
  if (!job) return t(`notifications.event.${item.code as 'dev_env.job' | 'dev_env.box'}`)
  // done: exit code 0; unknown: it ended by itself with no code the server could read (QA TC-6586); failed: the rest
  const o = job.exitCode === 0 ? 'Done' : job.exitCode === null && (!job.reason || job.reason === 'lost') ? 'Unknown' : 'Failed'
  if (job.chatTitle) return isolate(locale, `notifications.event.dev_env.job${o}In`, { title: job.chatTitle }, ['title'])
  return t(`notifications.event.dev_env.job${o}`)
}

type T = ReturnType<typeof useT>

/** A member's ask to add an app (shared/src/api/service-requests.ts): to an owner or admin, who asks ("Alice and 2
 * others asked to add Gmail"); to the member who asked, that it is ready. Never an admin's name. */
const serviceRequestText = (item: InboxNotification, sr: NonNullable<InboxNotification['serviceRequest']>, t: T) => {
  const service = requestableName(sr.service)
  if (item.code === 'service.ready') return t('notifications.event.service.readyNamed', { service })
  // closed without the app (an admin's Dismiss, or the 30 days): they may ask again (QA TC-2946)
  if (item.code === 'service.closed') return t(sr.closed === 'expired' ? 'notifications.event.service.expiredNamed' : 'notifications.event.service.dismissedNamed', { service })
  if (!sr.name) return t('notifications.event.service.requestSomeone', { service })
  return sr.others ? t('notifications.event.service.requestMore', { name: sr.name, n: sr.others, service }) : t('notifications.event.service.requestNamed', { name: sr.name, service })
}

/** Where an app's setup is in Admin › Connected apps: Google Drive's page, a Google app's, or a listed service's page
 * (its "Connect for the team"). */
export const serviceSetupLink = (service: NonNullable<InboxNotification['serviceRequest']>['service']) =>
  service === 'google-drive' ? '/admin/connectors?drive=1' : isGoogleRequestable(service) ? `/admin/connectors?app=${encodeURIComponent(service)}` : `/admin/connectors/${encodeURIComponent(service)}`

/** Someone started to see a project I am in (docs/DECISIONS.md "Project contents only for members": an owner or admin
 * who added themselves, or anyone through a group): who, while their account is there, and the project, while I still
 * see it; "누군가" and "프로젝트" for the part the server leaves out. */
export function projectJoinedText(j: NonNullable<InboxNotification['projectJoined']>, t: T): string {
  // I was the one let in (QA TC-r2u-03): who added me, and the project while I see it
  // (a project I no longer see: its name as I was let in, QA 12-11; who added me while their account is there)
  if (j.you) {
    const project = j.project?.name ?? j.projectName
    if (j.by && project) return t('notifications.event.project.addedYouBy', { name: j.by, project })
    if (project) return t('notifications.event.project.addedYouProject', { project })
    if (j.by) return t('notifications.event.project.addedYouByName', { name: j.by })
    return t('notifications.event.project.addedYou')
  }
  if (j.name && j.project) return t('notifications.event.project.joinedNamed', { name: j.name, project: j.project.name })
  if (j.name) return t('notifications.event.project.joinedName', { name: j.name })
  if (j.project) return t('notifications.event.project.joinedProject', { project: j.project.name })
  return t('notifications.event.project.joined')
}

/** A password reset link made for me (QA TC-202): who made it and, while it still works, how to stop it. */
export const resetLinkText = (r: NonNullable<InboxNotification['resetLink']>, t: T) => {
  const who = r.server ? t('notifications.resetLink.server') : r.by ? t('notifications.resetLink.by', { name: r.by }) : t('notifications.resetLink.admin')
  return r.open ? `${who} ${t('notifications.resetLink.openHint')}` : who
}

/** "{name} joined the team.", or for a guest the one place they joined: "{name} joined 'Quote prep' as a guest." (a group
 * chat with no name, or a place the reader is not in: "joined a group chat / a project as a guest") */
export function joinedText(j: NonNullable<InboxNotification['joined']>, t: T): string {
  if (!j.guestPlace) return t('teamLink.joinedNotice', { name: j.name })
  if (j.guestPlace.name) return t('teamLink.joinedGuest', { name: j.name, place: j.guestPlace.name })
  if (j.guestPlace.kind === 'project') return t('teamLink.joinedGuestProject', { name: j.name })
  // no name and the reader is in the place or is an admin (id is not null): the room has no name of its own, a group chat;
  // for anyone else the room may be a private channel the reader cannot see, so the general words
  return t(j.guestPlace.id !== null ? 'teamLink.joinedGuestGroup' : 'teamLink.joinedGuestChat', { name: j.name })
}

/** A team template's notice (QA TC-2980): it is ready, it changed (sign in again with your own account, or enter your
 * own key again: as the template signs in), or it is no longer for me. With its name while the template is there. */
export function templateText(item: Pick<InboxNotification, 'code' | 'template' | 'templateLeft'>, t: T): string {
  const tp = item.template
  if (item.templateLeft) return tp ? t('notifications.event.integration.template_leftNamed', { name: tp.name }) : t('notifications.event.integration.template_left')
  if (item.code === 'integration.template_reconnect') {
    if (!tp) return t('notifications.event.integration.template_reconnect')
    return t(tp.signIn ? 'notifications.event.integration.template_reconnectNamedSignIn' : 'notifications.event.integration.template_reconnectNamed', { name: tp.name })
  }
  if (!tp) return t('notifications.event.integration.template')
  return t(tp.signIn ? 'notifications.event.integration.templateNamedSignIn' : 'notifications.event.integration.templateNamed', { name: tp.name })
}

/** Added to a group chat (docs/decisions/20261202-activity-quiet-cleanup.md): who did, and the chat by its own name (an
 * unnamed group chat: "a group chat"); one I am no longer in names no chat. */
function roomAddedText(a: NonNullable<InboxNotification['roomAdded']>, t: T): string {
  if (a.gone) return a.by ? t('notifications.event.room.addedGoneBy', { by: a.by }) : t('notifications.event.room.addedGone')
  if (a.by) return a.name ? t('notifications.event.room.addedByNamed', { by: a.by, name: a.name }) : t('notifications.event.room.addedBy', { by: a.by })
  return a.name ? t('notifications.event.room.addedNamed', { name: a.name }) : t('notifications.event.room.added')
}

/** A shared chat's conversation row (Activity, the 활동 panel): a reply in a thread under an answer, or a mention of me in
 * the chat itself (a people message or a message to Trina: 'chat.message' with `chatMessage.mention`) */
export const isChatConversationRow = (item: Pick<InboxNotification, 'code' | 'chatMessage'>): boolean =>
  item.code === 'chat.thread_reply' || (item.code === 'chat.message' && !!item.chatMessage?.mention)

/** Who, where and whether it mentions me, of a chat conversation row (isChatConversationRow); `gone`: I no longer see it */
export function chatRowOf(item: Pick<InboxNotification, 'code' | 'chatThread' | 'chatMessage' | 'chatId'>): { byId?: string; name: string | null; title: string | null; mention: boolean; gone: boolean; preview: string | null } {
  if (item.code === 'chat.message') {
    const m = item.chatMessage
    if (!m || !item.chatId) return { name: null, title: null, mention: false, gone: true, preview: null }
    return { ...(m.byId ? { byId: m.byId } : {}), name: m.name ?? null, title: m.title ?? null, mention: !!m.mention, gone: false, preview: m.preview ?? null }
  }
  const th = item.chatThread
  if (!th || th.gone) return { name: null, title: null, mention: false, gone: true, preview: null }
  return { ...(th.byId ? { byId: th.byId } : {}), name: th.name, title: th.title, mention: !!th.mention, gone: false, preview: null }
}

/** A chat conversation row's line (Activity, the 활동 panel): the row shows who above or before it and the chat beside
 * it, so the line names neither ("Replied in a thread."), never "QA Member: QA Member replied …". A mention in the chat
 * itself: its message's first line (the row's @ says it is a mention), "Mentioned you." once it is deleted. */
export function chatThreadRowLine(item: Pick<InboxNotification, 'code' | 'chatThread' | 'chatMessage' | 'chatId'>, t: T): string {
  const r = chatRowOf(item)
  if (r.gone) return t('notifications.event.chat.thread_replyGone')
  if (item.code === 'chat.message') return r.preview ?? t('notifications.event.chat.mentionLine')
  return t(r.mention ? 'notifications.event.chat.thread_mentionLine' : 'notifications.event.chat.thread_replyLine')
}

/** The words of a notice of the app's own. A scheduled run names its task while the task is there (the person's own
 * words, in <bdi>); without it, "a scheduled task" as before. */
export function noticeText(item: InboxNotification, t: T, locale: Locale): ReactNode {
  if (item.handover) return handoverNoticeNode(locale, item.handover)
  if (item.code === 'credential.change' && item.credentialChange) return credentialChangeText(item.credentialChange, t)
  if (item.code === 'room.dm' || item.code === 'room.mention') return roomText(item, t)
  if (item.code === 'dev_env.job' || item.code === 'dev_env.box') return devEnvText(item, t, locale)
  // "tried to use Trina but it isn't set up yet" (POST /api/me/ai-not-ready/tell), with the name while the account is there
  if (item.code === 'onboarding.ai_request' && item.notReady) return item.requester ? t('notifications.event.onboarding.ai_notReadyNamed', { name: item.requester.name }) : t('notifications.event.onboarding.ai_notReady')
  if (item.code === 'onboarding.ai_request' && item.requester) return t('notifications.event.onboarding.ai_requestNamed', { name: item.requester.name })
  if (item.code === 'skills.merge_waiting' && item.merges) return t('notifications.event.skills.merge_waitingN', { n: item.merges.n })
  // a suggested edit to a skill (docs/decisions/20261130-team-skill-edit-suggestions.md)
  // who suggested it, when the server says (QA TC-9543)
  if (item.code === 'skill.suggested' && !item.contribution && item.suggestedBy) return t(item.skillEdit ? 'notifications.event.skill.suggestedEditNamed' : 'notifications.event.skill.suggestedNamed', { name: item.suggestedBy })
  // my own suggestion answered: which skill and how (audit 12-02 #37: five rows said only "was reviewed")
  if (item.code === 'skill.reviewed' && item.skillReview) return t(`notifications.event.skill.${item.skillEdit ? 'edit' : 'suggestion'}${item.skillReview.outcome === 'approved' ? 'Approved' : 'Declined'}`, { name: item.skillReview.name })
  if (item.skillEdit && (item.code === 'skill.suggested' || item.code === 'skill.reviewed')) return t(item.code === 'skill.suggested' ? 'notifications.event.skill.suggestedEdit' : 'notifications.event.skill.reviewedEdit')
  if (item.code === 'skill.suggested' && item.contribution) return item.contribution.name ? t('notifications.event.skill.contributed', { name: item.contribution.name, n: item.contribution.n }) : t('notifications.event.skill.contributedGone', { n: item.contribution.n })
  if (item.code === 'team.joined') return item.joined ? joinedText(item.joined, t) : t('teamLink.joinedNoticeGone')
  if (item.code === 'project.joined' && item.projectJoined) return projectJoinedText(item.projectJoined, t)
  if (item.code === 'room.added' && item.roomAdded) return roomAddedText(item.roomAdded, t)
  // a mention in a comment on an artifact (docs/decisions/20261214-artifacts-comments.md): who and which artifact while I
  // still open it; never the comment's words
  if (item.code === 'artifact.comment_mention') {
    const a = item.artifactComment
    if (!a || a.gone || !a.title) return t('notifications.event.artifact.comment_mentionGone')
    return a.by ? t('notifications.event.artifact.comment_mentionBy', { by: a.by, title: a.title }) : t('notifications.event.artifact.comment_mention')
  }
  // a chat shared with me (docs/DECISIONS.md "Chats shared with people and groups"): who shared it while their account is
  // there; one I no longer see says so with who shared it, as a row of its own ("A chat from Mina …", QA TC-7047: no
  // title, it may have been renamed since; no link)
  if (item.code === 'chat.shared' && item.chatShared) return item.chatShared.gone ? (item.chatShared.name ? t('notifications.event.chat.sharedGoneNamed', { name: item.chatShared.name }) : t('notifications.event.chat.sharedGoneAny')) : item.chatShared.name ? t('notifications.event.chat.sharedNamed', { name: item.chatShared.name }) : t('notifications.event.chat.shared')
  // a chat shared with me that I lost (docs/decisions/20261122-shared-chat-leave-and-lost-notices.md): why, and who
  if (item.code === 'chat.lost' && item.chatLost) return chatLostText(item.chatLost, t, locale)
  // someone left a chat I shared (QA TC-v1a-02)
  if (item.code === 'chat.left') return item.chatLeft?.name ? t('notifications.event.chat.leftNamed', { name: item.chatLeft.name }) : t('notifications.event.chat.left')
  // a group I was in was deleted: its folder stays, for admins only (docs/decisions/20261202-files-sharing-p1.md)
  if (item.code === 'group.deleted') {
    const g = item.groupDeleted
    if (!g?.name || !g.folder) return t('notifications.event.group.deleted')
    return g.by ? t('notifications.event.group.deletedNamed', { by: g.by, name: g.name, folder: g.folder }) : t('notifications.event.group.deletedNoBy', { name: g.name, folder: g.folder })
  }
  // a reply in a thread I follow under an AI answer of a shared chat: who and which chat while I still see it; else it
  // says so with nothing of it
  // a reply of it mentions me (docs/decisions/20261118-chat-thread-mentions.md): "mentioned you", by who did
  if (item.code === 'chat.thread_reply' && item.chatThread?.mention && !item.chatThread.gone) return item.chatThread.name && item.chatThread.title ? isolate(locale, 'notifications.event.chat.thread_mentionNamed', { name: item.chatThread.name, title: item.chatThread.title }, ['name', 'title']) : t('notifications.event.chat.thread_mention')
  if (item.code === 'chat.thread_reply') return !item.chatThread || item.chatThread.gone ? t('notifications.event.chat.thread_replyGone') : item.chatThread.name && item.chatThread.title ? isolate(locale, 'notifications.event.chat.thread_replyNamed', { name: item.chatThread.name, title: item.chatThread.title }, ['name', 'title']) : t('notifications.event.chat.thread_reply')
  if (item.code.startsWith('file.')) return fileShareText(item, t)
  if (item.code === 'access.requested' || item.code === 'access.answered') return accessRequestText(item, t)
  if (item.code === 'onboarding.first_run') return firstRunText(t, locale, item)
  if (item.code === 'account.deletion_request') return deletionNoticeText(t, item, locale)
  if (item.code === 'account.deletion_due') return deletionDueText(t, item, locale)
  if (item.code === 'account.reset_link' && item.resetLink) return resetLinkText(item.resetLink, t)
  // a Google account connected to my account (Sign in with Google): while it is still there, what to do if it wasn't me
  if (item.code === 'account.google_connected' && item.googleConnected?.connected) return t('notifications.googleConnected.connected')
  // an app in a room paused for the day (docs/DECISIONS.md "Apps posting in rooms")
  if (item.code === 'room_app.paused' && item.roomApp) return pausedNoticeText(item.roomApp, t, locale)
  if (item.code === 'room_app.leaver' && item.roomAppLeaver) return leaverNoticeText(item.roomAppLeaver, t)
  if (item.code === 'integration.request' && item.request) return t('notifications.event.integration.requestNamed', { name: item.request.name, host: item.request.host })
  if (item.code === 'drive.share_reconnect' && item.driveShare) return t('notifications.event.drive.share_reconnectNamed', { name: item.driveShare.name })
  if ((item.code === 'service.request' || item.code === 'service.ready' || item.code === 'service.closed') && item.serviceRequest) return serviceRequestText(item, item.serviceRequest, t)
  // older AI-made files with a saved key in them (QA TC-3082): how many I may open now; none: they moved or went
  if (item.code === 'files.stored_key' && item.keyFiles) return item.keyFiles.n ? t('notifications.event.files.stored_keyN', { n: item.keyFiles.n }) : t('notifications.event.files.stored_keyGone')
  // an own connection other than Google Drive that needs a sign-in again, by its name (QA TC-2945)
  if (item.code === 'connection.reconnect' && item.connection) return t('notifications.event.connection.reconnectNamed', { name: item.connection.name })
  if (item.code === 'integration.template' || item.code === 'integration.template_reconnect') return templateText(item, t)
  // the team's disk is filling (owners and admins): how full, and the files in conversations once measured (none: not
  // named); one no
  // longer an admin gets no numbers and falls through to the plain words below
  if (item.code === 'storage.filling' && item.storage) return !item.storage.roomsBytes
    ? t('notifications.event.storage.fillingPct', { pct: item.storage.percent })
    : t('notifications.event.storage.fillingRooms', { pct: item.storage.percent, size: formatSize(item.storage.roomsBytes, locale) })
  // asked to tidy my files in conversations: who asked while their account is there
  if (item.code === 'storage.cleanup') return item.cleanup?.by ? t('notifications.event.storage.cleanupNamed', { name: item.cleanup.by }) : t('notifications.event.storage.cleanup')
  const title = item.schedule?.title
  // a sign-in template: the member signs in with their own account; a key template: their own key (QA TC-3052)
  if (item.code === 'schedule.failure' && item.needsKey) return title
    ? isolate(locale, item.needsKey.signIn ? 'notifications.event.schedule.needsSignInNamed' : 'notifications.event.schedule.needsKeyNamed', { title, name: item.needsKey.name }, ['title', 'name'])
    : t(item.needsKey.signIn ? 'notifications.event.schedule.needsSignIn' : 'notifications.event.schedule.needsKey', { name: item.needsKey.name })
  // a task paused because only the project's members can use it now (the owner or an admin who may add themselves):
  // it starts again once they do (docs/DECISIONS.md "Projects from before the update: one card, Add me to these")
  if (item.code === 'schedule.failure' && item.projectGone && item.membersOnly) return title
    ? isolate(locale, 'notifications.event.schedule.membersOnlyNamed', { title }, ['title'])
    : t('notifications.event.schedule.membersOnly')
  // a run that did not start because its owner no longer sees the task's project
  if (item.code === 'schedule.failure' && item.projectGone) return title
    ? isolate(locale, 'notifications.event.schedule.projectGoneNamed', { title }, ['title'])
    : t('notifications.event.schedule.projectGone')
  // a task whose save folder lapsed: check it again on the Scheduled page (its runs save in the own folder meanwhile)
  if (item.code === 'schedule.failure' && item.saveLapsed) return title
    ? isolate(locale, 'notifications.event.schedule.saveLapsedNamedFiles', { title }, ['title'])
    : t('notifications.event.schedule.saveLapsedFiles')
  if (item.code === 'schedule.failure' && item.review) return t('notifications.event.schedule.review')
  if (item.code === 'schedule.success' || item.code === 'schedule.failure') {
    const kind = item.code === 'schedule.success' ? 'success' : item.outcome === 'problems' ? 'problems' : 'failure'
    return title ? isolate(locale, `notifications.event.schedule.${kind}Named`, { title }, ['title']) : t(`notifications.event.schedule.${kind}`)
  }
  return t(`notifications.event.${item.code}`)
}

/** The 'file.*' notices (QA TC-3093, docs/DECISIONS.md "A member shares their own files"): who and which file while
 * they are there; `gone`: the file (or the request) is no longer there, without its name. A decline names no file. */
export function fileShareText(item: InboxNotification, t: T): string {
  const f = item.fileShare
  const code = item.code as 'file.shared' | 'file.access_requested' | 'file.access_answered' | 'file.unshared_by_move'
  if (code === 'file.access_answered') return t('notifications.event.file.access_answered')
  // several files in one press (docs/decisions/20261116-file-share-everyone.md): "Mina shared 5 files with you"
  if (code === 'file.shared' && f && !f.gone && f.count && f.batchId) return f.by ? t('notifications.event.file.sharedMany', { by: f.by, n: f.count }) : t('notifications.event.file.sharedManyNoName', { n: f.count })
  if (code === 'file.shared' && (!f || f.gone || !f.name)) return fileGoneText(f, t)
  if (!f || f.gone || !f.name) return t(`notifications.event.${code}`)
  // a folder (folder sharing): shared with me; to its owner, paused (the folder on the server is not the one shared) or
  // ended (their move put it where nothing is shared)
  if (f.folder === 'paused') return t('notifications.event.file.folderPaused', { name: f.name })
  if (f.folder === 'ended') return t('notifications.event.file.folderEnded', { name: f.name })
  if (!f.by) return t(`notifications.event.${code}`)
  if (code === 'file.shared' && f.folder === 'shared') return t('notifications.event.file.sharedFolder', { by: f.by, name: f.name })
  if (code === 'file.shared') return t('notifications.event.file.sharedNamed', { by: f.by, name: f.name })
  // asked for someone else ("Ask <owner>" under an AI step): who would get it
  if (code === 'file.access_requested' && f.for) return t('notifications.event.file.access_requestedFor', { by: f.by, name: f.name, for: f.for })
  if (code === 'file.access_requested') return t('notifications.event.file.access_requestedNamed', { by: f.by, name: f.name })
  return t('notifications.event.file.unshared_by_moveNamed', { by: f.by, name: f.name })
}

/** A file (or folder) shared with me that no longer opens (docs/decisions/20261120-file-share-gone-notice.md): who shared
 * it while their account is there, and why when the server knows; never its name. */
function fileGoneText(f: InboxNotification['fileShare'], t: T): string {
  const folder = f?.folder === 'shared'
  const line = f?.by
    ? t(folder ? 'notifications.event.file.goneFolderBy' : 'notifications.event.file.goneBy', { by: f.by })
    : t(folder ? 'notifications.event.file.goneFolder' : 'notifications.event.file.gone')
  return f?.why ? `${line} ${t(`notifications.event.file.goneWhy.${f.why}`)}` : line
}

/** A request to open my chat or project, and the answer to mine (docs/decisions/20261116-chat-project-ask-access.md):
 * who and which while they are there; a decline names nothing; added to a project: its name while I see it. */
export function accessRequestText(item: InboxNotification, t: T): string {
  const a = item.accessRequest
  if (item.code === 'access.answered') {
    if (a?.state === 'approved' && a.file) return a.name && !a.gone ? t('notifications.event.access.fileAdded', { file: a.file.name, name: a.name }) : t('notifications.event.access.fileAddedUntitled', { file: a.file.name })
    if (a?.state !== 'approved') return t('notifications.event.access.answered')
    return a.name && !a.gone ? t('notifications.event.access.addedToProject', { name: a.name }) : t('notifications.event.access.addedToProjectGone')
  }
  if (!a || a.gone || !a.by) return t('notifications.event.access.requested')
  if (a.kind === 'project' && a.name) return t('notifications.event.access.requestedProject', { by: a.by, name: a.name })
  if (a.kind === 'chat' && a.file) return a.name ? t('notifications.event.access.requestedChatFile', { by: a.by, file: a.file.name, name: a.name }) : t('notifications.event.access.requestedChatFileUntitled', { by: a.by, file: a.file.name })
  if (a.kind === 'chat') return a.name ? t('notifications.event.access.requestedChat', { by: a.by, name: a.name }) : t('notifications.event.access.requestedChatUntitled', { by: a.by })
  return t('notifications.event.access.requested')
}

/** What makes two notices of the same day one Activity row (foldSame; docs/decisions/20261202-activity-quiet-cleanup.md):
 * the same words and the same place they open (two answers in two chats say the same words and stay two rows). The place
 * is the link's page, not its item: three "Your edit to 'leave-request' was approved" each open Skills › Mine at their
 * own suggestion (?mine=<id>) and are one row (QA 12-03 #37). Null: the notice never folds (its words are not text). */
export function noticeFoldKey(item: InboxNotification, t: T, locale: Locale): string | null {
  const words = noticeText(item, t, locale)
  if (typeof words !== 'string') return null
  const to = noticeLink(item)?.to ?? ''
  const q = to.indexOf('?')
  return `${words}|${q < 0 ? to : to.slice(0, q)}|${item.chatId ?? ''}`
}

/** Where a notice of the app's own opens, with its link's test id: the result chat of a scheduled run, the page of the
 * rest. Null: nowhere (a source I may no longer read, a notice that only tells), and its row is no link. */
export function noticeLink(item: InboxNotification): { to: string; testId: string } | null {
  // a message in a shared chat (a mention's row): the chat at that message
  // (a people message: /p/, its own ids; a message of the conversation: /m/)
  if (item.link === 'chat' && item.chatId && item.code === 'chat.message' && item.chatMessage?.messageId) return { to: `/c/${encodeURIComponent(item.chatId)}/${item.chatMessage.people ? 'p' : 'm'}/${encodeURIComponent(item.chatMessage.messageId)}`, testId: 'notification-chat-link' }
  if (item.link === 'chat' && item.chatId) return { to: `/c/${encodeURIComponent(item.chatId)}`, testId: 'notification-chat-link' }
  // a chat thread's reply opens the thread (/c/<chat>/t/<answer>) while I still see it
  if (item.link === 'chat_thread' && item.chatThread?.chatId && item.chatThread.rootId && !item.chatThread.gone) return { to: `/c/${encodeURIComponent(item.chatThread.chatId)}/t/${encodeURIComponent(item.chatThread.rootId)}`, testId: 'notification-chat-thread-link' }
  // a file shared with me, or one of mine moved: its link page while it is there (a request answers in the row instead)
  if (item.link === 'file' && item.fileShare?.linkId && !item.fileShare.gone && item.code !== 'file.access_requested') return { to: fileLinkUrl(item.fileShare.linkId), testId: 'notification-file-link' }
  // several files in one press: their list
  if (item.link === 'file' && item.fileShare?.batchId && !item.fileShare.gone && item.code === 'file.shared') return { to: fileBatchUrl(item.fileShare.batchId), testId: 'notification-file-batch-link' }
  // an app that paused: its settings in its room, while I am in it
  if (item.code === 'room_app.paused') { const to = pausedNoticeLink(item.roomApp); return to ? { to, testId: 'notification-room-app-link' } : null }
  if (item.code === 'room_app.leaver') { const to = leaverNoticeLink(item.roomAppLeaver); return to ? { to, testId: 'notification-room-app-leaver-link' } : null }
  // a mention in a comment on an artifact: the viewer at that comment, while I open the artifact
  if (item.code === 'artifact.comment_mention') return item.artifactComment?.artifactId && item.artifactComment.commentId && !item.artifactComment.gone ? { to: `${artifactDocUrl(item.artifactComment.artifactId)}?comment=${encodeURIComponent(item.artifactComment.commentId)}`, testId: 'notification-artifact-comment-link' } : null
  // added to a group chat: the chat, while I am in it
  if (item.code === 'room.added') return item.roomAdded?.roomId && !item.roomAdded.gone ? { to: `/rooms/${encodeURIComponent(item.roomAdded.roomId)}`, testId: 'notification-room-added-link' } : null
  if (item.link === 'room' && item.room) return { to: roomNoticeLink(item.room), testId: 'notification-room-link' }
  if (item.link === 'project' && item.devEnv) return { to: `/projects/${encodeURIComponent(item.devEnv.projectId)}`, testId: 'notification-project-link' }
  // added to a project I asked to join: the project, while I see it
  if (item.code === 'access.answered' && item.link === 'project' && item.accessRequest?.targetId && !item.accessRequest.gone) return { to: `/projects/${encodeURIComponent(item.accessRequest.targetId)}`, testId: 'notification-access-project-link' }
  if (item.code === 'project.joined' && item.projectJoined?.project) return { to: `/projects/${encodeURIComponent(item.projectJoined.project.id)}`, testId: 'notification-project-link' }
  if (item.review) return { to: '/scheduled', testId: 'notification-review-link' }
  if (item.saveLapsed) return { to: '/scheduled', testId: 'notification-save-lapsed-link' }
  // an own connection other than Google Drive: its own page (a Google app's, or the connection's)
  if (item.code === 'connection.reconnect' && item.connection) return { to: item.connection.googleApp ? connectorHref(item.connection.googleApp) : connectionHref(item.connection.id), testId: 'notification-connection-link' }
  if (item.link === 'connections') return { to: connectorHref('google-drive'), testId: 'notification-connections-link' }
  // a member's ask: the app's setup while one waits (an owner or admin), the app's page once it is ready (the member)
  if (item.code === 'service.request' && item.serviceRequest?.open) return { to: serviceSetupLink(item.serviceRequest.service), testId: 'notification-service-request-link' }
  if (item.code === 'service.ready' && item.serviceRequest) return { to: connectorHref(item.serviceRequest.service), testId: 'notification-service-ready-link' }
  // closed without the app: its page, where they may ask again
  if (item.code === 'service.closed' && item.serviceRequest) return { to: connectorHref(item.serviceRequest.service), testId: 'notification-service-closed-link' }
  if (item.link === 'integrations') return { to: integrationsLink(item), testId: item.template || item.needsKey ? 'notification-template-link' : 'notification-request-link' }
  if (item.link === 'admin_connectors') return { to: '/admin/connectors?drive=1', testId: 'notification-drive-share-link' }
  if (item.link === 'admin_credentials') return { to: '/admin/providers', testId: item.code === 'credential.change' ? 'notification-credential-link' : 'notification-ai-request-link' }
  if (item.code === 'team.joined') {
    // a guest joined: the owner and admins open Admin › Members (no id); the member who invited them, the room or project
    // they joined while they are in it (its id); anyone else nowhere (null)
    const place = item.joined?.guestPlace
    if (place && place.id !== undefined) return place.id ? { to: place.kind === 'room' ? `/rooms/${encodeURIComponent(place.id)}` : `/projects/${encodeURIComponent(place.id)}`, testId: 'notification-joined-link' } : null
    return { to: '/admin/members', testId: 'notification-joined-link' }
  }
  // a Google account connected to my account, still there: Settings › 보안·기기, where it is disconnected
  if (item.code === 'account.google_connected' && item.googleConnected?.connected) return { to: '/settings/security', testId: 'notification-google-connected-link' }
  // a reset link made for me that still works: Settings › 보안·기기, where changing the password ends it
  if (item.code === 'account.reset_link' && item.resetLink?.open) return { to: '/settings/security', testId: 'notification-reset-link-link' }
  // my own account's deletion date while the request is open: the page where I can keep the account
  if (item.link === 'account_deletion') return { to: '/settings/account/delete', testId: 'notification-deletion-due-link' }
  if (item.link === 'admin_members') return { to: `/admin/members?member=${encodeURIComponent(item.sourceId)}`, testId: 'notification-deletion-link' }
  if (item.link === 'skills') return { to: skillsLink(item), testId: 'notification-skills-link' }
  // the disk filling: the storage card (a phone's System › Storage; a computer lands on the card)
  if (item.link === 'admin_storage') return { to: '/admin/system/storage', testId: 'notification-storage-link' }
  // asked to tidy my files in conversations: Files you sent
  if (item.link === 'sent_files') return { to: '/sent-files', testId: 'notification-sent-files-link' }
  return null
}

const PREFERENCES_KEY = 'settings:notificationPreferences'

export function Notifications() {
  const t = useT(), locale = useLocale()
  const sound = useRoomSoundOn()
  // the team's phone notification address is an admin setting: only a sign-in that may manage now (lib/stepUp.ts)
  const admin = canManage(useMe())
  // a free-roam demo (store/demo.ts): no phone notifications and no push to this device (server/src/demo/guard.ts
  // refuses web push and phone devices); the inbox and the rooms' and work's choices stay
  const freeRoam = useFreeRoam()
  // as the server last said them here (store/listCache.ts): a visit after the first shows the switches at once and
  // reads them again behind it
  const [preferences, setPreferences] = useState<NotificationPreferences | null>(() => peekCached<NotificationPreferences>(PREFERENCES_KEY) ?? null)
  const [error, setError] = useState<string | null>(null)
  const life = useRef(0), sequence = useRef(0), writing = useRef(false)
  /** changes made while one is saving: sent together right after it (nothing waits for the server on screen) */
  const queued = useRef<Partial<NotificationPreferences> | null>(null)
  /** what the server has, as its last answer said (a read, or a save's answer): what a failed save goes back to */
  const saved = useRef<NotificationPreferences | null>(preferences)
  useEffect(() => { life.current++; return () => { life.current++ } }, [])
  /** `keepError`: the read after a failed save, which leaves that save's message up */
  const load = useCallback(async (keepError = false) => {
    const generation = life.current, seq = ++sequence.current
    try {
      const prefs = await api.call(API.getNotificationPreferences)
      if (generation !== life.current || seq !== sequence.current) return
      // while my changes are being saved, the switches show them, not a read from before the last one landed
      if (!writing.current) { saved.current = prefs; setPreferences(prefs); rememberCached(PREFERENCES_KEY, prefs) }
      if (!keepError) setError(null)
    } catch (e) { if (!keepError && generation === life.current && seq === sequence.current) setError(errorText(e, locale, t('error.network'))) }
    // useT returns a fresh function; its translations change only with locale.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locale])
  useEffect(() => {
    void load()
    const reload = reloadAsked.on(() => void load()), access = accessChanged.on(() => void load())
    return () => { reload(); access() }
  }, [load])
  // shown at once; saved in order, one request at a time (a change made meanwhile goes with the next one)
  const update = async (patch: Partial<NotificationPreferences>) => {
    const generation = life.current
    setPreferences(current => current ? { ...current, ...patch } : current)
    sequence.current++
    if (writing.current) { queued.current = { ...queued.current, ...patch }; return }
    writing.current = true
    try {
      for (let body: Partial<NotificationPreferences> | null = patch; body; body = queued.current, queued.current = null) {
        saved.current = await api.call(API.updateNotificationPreferences, { body })
        rememberCached(PREFERENCES_KEY, saved.current)
      }
    } catch (e) {
      queued.current = null; writing.current = false
      if (generation !== life.current) return
      // back to what the server has, not to the switches as they were when this save began: a change saved before it
      // (or in the same run of saves) stays. Then read the server again, as it may have more than its last answer said
      if (saved.current) setPreferences(saved.current)
      setError(errorText(e, locale, t('error.network')))
      await load(true)
      return
    }
    writing.current = false
    if (generation === life.current) await load()
  }
  // The way to Activity (the notices, pages/Activity.tsx), then the settings as plain sections: 대화, 작업·연결 알림,
  // 이 기기 (docs/DECISIONS.md "대화방 알림 설정"). No frames; the title is in the bar above on a phone
  // (SettingsDialog.tsx), so here it is for screen readers only.
  return <section className="flex flex-col gap-5" data-testid="notifications">
    <div><h2 className="text-title font-semibold max-md:sr-only">{t('notifications.title')}</h2><p className="mt-1 text-sm text-muted max-md:mt-0">{t('notifications.description')}</p></div>
    {error && <ErrorNote onRetry={() => void load()}>{error}</ErrorNote>}
    {!preferences && !error && <Skeleton lines={3} />}
    {/* the notices themselves are on their own page, Activity (pages/Activity.tsx); a phone's 나 list has its row with
        the count, and Activity's gear opens this page, so no way back to it here (it went round in a loop) */}
    <Link to="/activity" className="flex items-center gap-3 rounded-lg border border-line px-3 py-2.5 text-sm hover:bg-hover max-md:hidden" data-testid="notifications-activity">
      <Bell size={16} className="shrink-0 text-muted" aria-hidden />
      <span className="min-w-0 flex-1 font-medium">{t('inbox.open')}</span>
    </Link>
    {preferences && <RoomNotifySettings prefs={preferences} onChange={(patch) => void update(patch)} />}
    {preferences && <PrefSection title={t('notifications.section.work')} desc={t('notifications.preferenceHint')} testId="notifications-work">
      {/* a server from before a preference existed leaves it out: no row for it */}
      {workKeys.filter(key => typeof preferences[key] === 'boolean' && !(freeRoam && FREE_ROAM_HIDDEN_WORK_KEYS.has(key))).map(key => <PrefRow key={key} id={`np-${key}`} title={t(`notifications.${key}`)} desc={t(`notifications.${key}Desc`)}
        control={<Switch id={`np-${key}`} external describedBy={`np-${key}-desc`} checked={preferences[key] === true} onChange={v => void update({ [key]: v })} label={t(`notifications.${key}`)} testId={`notification-pref-${key}`} />} />)}
    </PrefSection>}
    {/* "Phone notifications" (docs/DECISIONS.md "Phone notifications when I'm away"): the person's own choice, for every
        device; a server from before it leaves it out (no row). Owners and admins also choose where the whole team's
        phone notifications go (docs/DECISIONS.md "Owners and admins choose where phone notifications go") */}
    {(preferences?.phoneWhen || admin) && !freeRoam && <PrefSection title={t('notifications.section.phone')} testId="notifications-phone">
      {preferences?.phoneWhen && <PrefRow id="np-phone-away" title={t('notifications.phoneAway')} desc={t('notifications.phoneAwayDesc')}
        control={<Switch id="np-phone-away" external describedBy="np-phone-away-desc" checked={preferences.phoneWhen === 'away'} onChange={v => void update({ phoneWhen: v ? 'away' : 'always' })} label={t('notifications.phoneAway')} testId="notification-phone-away" />} />}
      {admin && <PhoneGatewayRow />}
    </PrefSection>}
    {/* this device's: the chime (store/roomSound.ts, kept in this browser, never waits for the server and shows even when
        the server's choices could not be read) and push to this device (the desktop app: its own computer notifications) */}
    <PrefSection title={t('notifications.section.device')} testId="notifications-device">
      <PrefRow id="np-sound" title={t('notifications.sound')} desc={t('notifications.soundDesc')}
        control={<Switch id="np-sound" external describedBy="np-sound-desc" checked={sound} onChange={changeRoomSound} label={t('notifications.sound')} testId="notification-sound" />} />
      {/* a free-roam demo: no push to this device (server/src/demo/guard.ts refuses web push and phone devices) */}
      {freeRoam ? null : isDesktop() ? <DesktopNotifications /> : <PushNotifications />}
    </PrefSection>
  </section>
}

/** 'chat.lost': who stopped sharing it, moved it to the trash, or left the team (with when the chat goes). */
export function chatLostText(c: NonNullable<InboxNotification['chatLost']>, t: ReturnType<typeof useT>, locale: Locale): string {
  if (!c.name) return t('notifications.event.chat.lost')
  if (c.reason === 'stopped') return t('notifications.event.chat.lostStopped', { name: c.name })
  if (c.reason === 'deleted') return t('notifications.event.chat.lostDeleted', { name: c.name })
  return c.until ? t('notifications.event.chat.lostAccount', { name: c.name, date: formatDate(c.until, locale) }) : t('notifications.event.chat.lostAccountNow', { name: c.name })
}
