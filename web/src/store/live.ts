// Wires the WebSocket to the stores: one RealtimeClient per signed-in window.
import { PRODUCT } from '@mycel/shared'
import { WsClose, type ClientFrame, type CredentialLogin, type FileChange, type Memory, type ServerEvent, type ServerEventData } from '@mycel/shared/api'
import { api, API, renewWindowId, windowId } from '../lib/api'
import { guestRemoval } from '../lib/signedOut'
import { BrowserRelay } from '../lib/browserRelay'
import { LocalRelay, watchLocalAsking } from '../lib/localRelay'
import { answerComputerAsk } from '../lib/chromeAppLink'
import { browserSettingsBridge, desktop } from '../lib/desktop'
import { openTeamFile } from '../lib/sidePanel'
import { conflictText, toldHere } from '../lib/conflictNotice'
import { FILES_TRASH, navigateTo } from '../lib/nav'
import { keepUnsentAsDrafts } from '../lib/reload-guard'
import { pageServerChanged, reloadForServer } from '../lib/pageVersion'
import { Emitter } from '../lib/emitter'
import { defaultWsBase, RealtimeClient, type ConnState } from '../lib/realtime'
import { startActivity } from '../lib/presence'
import { setTypingOut } from '../lib/roomTyping'
import { lookingConnected, setLookingOut } from '../lib/lookingAt'
import { t } from '../i18n'
import { useChats } from './chats'
import { useDeckBuilds } from './deckBuilds'
import { demoAnswerEnded } from './demo'
import { useChatThreads } from './chatThreads'
import { usePeopleMessages } from './peopleMessages'
import { useAiAccess } from './aiAccess'
import { useEngines } from './engines'
import { transferredHere, useHandover } from './handover'
import { useJobs } from './jobs'
import { usePeople } from './people'
import { usePresence } from './presence'
import { useTyping } from './typing'
import { useRooms } from './rooms'
import { useSendQueue } from './sendQueue'
import { chatMessageSound, chatThreadSound, roomMessageSound, startRoomSound, stopRoomSound } from './roomSound'
import { useSession } from './session'
import { isGuestMe } from '../lib/guests'
import { chatThreadEvent, chatUpdated, roomMessage, roomUpdated, startSessionMarkers, stopSessionMarkers } from './sessionMarkers'
import { toast, useUi } from './ui'
import { accessChangedText } from '../lib/accessNotice'
import { useWelcome } from './welcome'

/** files.changed (only paths this person can read): the file screen refreshes the folder it shows. */
export const filesChanged = new Emitter<FileChange[]>()
export const memoryChanged = new Emitter<{ change: 'created' | 'updated' | 'deleted' | 'cleared'; memory: Memory | null }>()
/** an admin changed folder rules, groups or roles in a way that changes what this person sees (tab 5 "권한 회수") */
export const accessChanged = new Emitter<void>()
/** some file share changed somewhere (file_shares_changed: content-free, to every member, at most one a second;
 * docs/decisions/20261116-files-shared-with-me.md): Files › Shared with me reads again while it is on screen */
export const fileSharesChanged = new Emitter<void>()
/** a team skill changed, was suggested or reviewed: the team skills screens reload */
export const skillsChanged = new Emitter<void>()
/** Metadata-only inbox/preferences changed in this person's account. */
export const notificationsChanged = new Emitter<void>()
/** one of my connections went without me (an admin changed or deleted the template it was made from, or it is no longer
 * for me): the Connectors page reads its lists again */
export const integrationsChanged = new Emitter<void>()
/** this window changed a scheduled task (resumed one from its card): the "paused for review" banner recounts */
export const schedulesChanged = new Emitter<void>()
/** the team's AI connections or engine choice changed (engine_choice_changed): Admin › AI providers checks its engines
 * again (a browser sign-in that finished turns "Sign-in needed" into "Connected" at once) */
export const enginesChanged = new Emitter<void>()
/** a ChatGPT sign-in this person started (Admin / Settings > AI providers): its address, code and result */
export const credentialLogin = new Emitter<CredentialLogin>()
/** who is in a team project changed (someone joined or left it, a guest accepted their invite): its page reads its
 * people again (server/src/chat/project-joins.ts, the notice project_people_changed; its message is the projects' ids, comma-separated) */
export const projectPeopleChanged = new Emitter<string>()
/** the server could not resume us: screens that hold REST data reload it */
export const reloadAsked = new Emitter<'reset' | 'resync'>()
/** every chat.updated, also for a chat the chat list does not keep (someone else's shared chat I have not written in):
 * a project's page applies those of its project (pages/Projects.tsx) */
export const chatChanged = new Emitter<ServerEventData<'chat.updated'>>()
/** my list folders changed (navFolders.changed, docs/DECISIONS.md "List folders"): the Trina list reads its groups again */
export const navFoldersChanged = new Emitter<'chats' | 'rooms'>()
/** an answer of this chat took a step or ended (message.step / message.done), also for a chat no screen has open: the
 * company profile step asks for its draft's pages right away instead of at its next poll */
export const chatActivity = new Emitter<string>()

let client: RealtimeClient | null = null
let relay: BrowserRelay | null = null
/** apps on this computer (lib/localRelay.ts) */
let localRelay: LocalRelay | null = null
let stopAsking: (() => void) | null = null
/** this window's own activity for the team's online status (lib/presence.ts) */
let activity: ReturnType<typeof startActivity> | null = null
let firstServerVersion: string | null = null

/** A hello from the server: the first one sets the version this page runs with; a later one with another version says
 * once that a new version is ready. Reconnects that say it again add no second notice (QA TC-273: four were stacked). */
export function serverHello(serverVersion: string) {
  if (firstServerVersion === null) { firstServerVersion = serverVersion; return }
  if (serverVersion === firstServerVersion || useUi.getState().updateReady) return
  useUi.getState().setUpdateReady(true)
  toast({ level: 'info', text: t('update.ready'), sticky: true, action: { label: t('update.reload'), run: () => { keepUnsentAsDrafts(); location.reload() } } })
}

/** replay: the server sent it again after a reconnect (lib/realtime.ts); it is applied, but nothing rings for it */
export function dispatch(ev: ServerEvent, meta: { replay: boolean } = { replay: false }) {
  // Every toast an event raises goes through `say`: a replayed event is old news (it happened while this window was
  // away), so it changes the screens but raises no toast. One rule for every case, not a check per case (audit
  // 2026-12-02 A1: replayed conflict notices piled up over a waiting card). Nothing told here exists only as a toast:
  // a conflict copy is in the files list, a job's end and a connection request are in Activity, an MCP app's browser
  // ask is linked in its answer, a skill change on Team skills.
  const say = (n: Parameters<typeof toast>[0]) => { if (!meta.replay || n.level === 'error') toast({ ...n, fold: true }) }
  if (ev.type === 'message.step' || ev.type === 'message.done') chatActivity.emit(ev.data.chatId)
  // a free-roam demo's meter and limit (store/demo.ts): read again after each answer, at once when one hit the limit
  if (ev.type === 'message.done' && ev.data.message.role === 'assistant' && !meta.replay) demoAnswerEnded(ev.data.message.error)
  switch (ev.type) {
    case 'queue.position':
      useChats.getState().handleEvent(ev)
      return
    case 'chat.updated':
      // session markers (store/sessionMarkers.ts): a live change worth it is told, after a wait
      chatUpdated(ev, meta)
      // a person's message in a chat shared with people that gave me a notice rings as a room's (store/roomSound.ts)
      chatMessageSound(ev.data.chatId, ev.data.notice, meta.replay)
      useChats.getState().handleEvent(ev)
      chatChanged.emit(ev.data)
      return
    case 'message.created':
    case 'message.delta':
    case 'message.step':
    case 'message.attachments':
    case 'message.done':
    case 'turn.busy':
    case 'turn.request':
    case 'turn.request.closed':
    case 'artifact.updated':
      useChats.getState().handleEvent(ev)
      return
    case 'chat.queue':
      // my messages waiting in a chat changed, on this device or another (store/sendQueue.ts): the server's queue now
      useSendQueue.getState().apply(ev.data.chatId, ev.data.queue)
      return
    case 'chat.people':
      // a people message of a shared chat (store/peopleMessages.ts): a new one, an edit, a delete, my "read by N"; one
      // that gave me a notice rings as a room's message does (store/roomSound.ts), never an edit or a delete
      usePeopleMessages.getState().handleEvent(ev.data)
      if (ev.data.change === 'created' && ev.data.notice) chatMessageSound(ev.data.chatId, { messageId: ev.data.message.id }, meta.replay)
      return
    case 'chat.thread':
      // a thread under an AI answer of a shared chat (store/chatThreads.ts): its replies and the line under the answer;
      // a reply that gave me a notice is told in the desktop app (store/sessionMarkers.ts)
      chatThreadEvent(ev, meta)
      chatThreadSound(ev.data, meta.replay)
      useChatThreads.getState().handleEvent(ev.data)
      return
    case 'deck.progress':
      // an intro deck being built (docs/DECISIONS.md "D2", round 2): the chat's block and the panel (its end is told
      // like any answer's: session markers)
      useDeckBuilds.getState().handleEvent(ev.data.chatId, ev.data.build)
      return
    case 'files.changed':
      filesChanged.emit(ev.data.changes)
      return
    case 'room.message':
      // a message the server gave me a notice of: told in the desktop app like the Inbox and push (store/sessionMarkers.ts)
      roomMessage(ev, meta)
      useRooms.getState().handleEvent(ev)
      // its writer is no longer typing it (their "stopped" may come a moment later)
      if (ev.data.message.author) useTyping.getState().sent(ev.data.roomId, ev.data.message.threadRootId ?? null, ev.data.message.author.id)
      // a new message meant for me rings once on this device (store/roomSound.ts); an edit or a delete never does
      roomMessageSound(ev.data.roomId, ev.data.message, meta.replay)
      return
    case 'room.updated':
      // a room I am out of: nothing of it is told any more
      roomUpdated(ev)
      useRooms.getState().handleEvent(ev)
      return
    case 'room.message.updated':
    case 'room.read':
    case 'room.thread':
    // a reaction never rings (nor counts anywhere)
    case 'room.reactions':
      // the team chat rooms (store/rooms.ts): only the room's members get these
      useRooms.getState().handleEvent(ev)
      return
    case 'files.conflict': {
      // a save met a newer version (mine or someone else's): both people hear about the conflict copy, once each
      // (lib/conflictNotice.ts: a save from this window already said it)
      const copy = ev.data.copyPath
      if (toldHere(ev.data.path)) return
      // not sticky (it sat over the composer until closed): the copy stays in the files list, so a long time is enough
      say({ level: 'warn', text: conflictText(ev.data.path, ev.data.by), ms: 15_000, action: { label: t('files.openCopy'), run: () => openTeamFile(copy) } })
      return
    }
    case 'job.progress':
      useJobs.getState().progress(ev.data.jobId, ev.data.kind, ev.data.progress, ev.data.message)
      return
    case 'job.done':
      useJobs.getState().done(ev.data.job)
      return
    case 'memory.changed':
      memoryChanged.emit(ev.data)
      return
    case 'credential.login':
      credentialLogin.emit(ev.data)
      return
    case 'notice':
      if (ev.data.code === 'notifications.changed') {
        notificationsChanged.emit()
        return
      }
      if (ev.data.code === 'file_shares_changed') {
        // quiet: an open Shared with me reads again (nothing is read while it is not on screen)
        fileSharesChanged.emit()
        return
      }
      if (ev.data.code === 'integrations_changed') {
        // quiet: the inbox notice says what to do (connect it again); an open Connectors page drops the old row
        integrationsChanged.emit()
        return
      }
      if (ev.data.code === 'skills_changed') {
        // quiet: what waits for my review in Team skills changed by someone else's doing (another reviewer registered or
        // turned down a suggestion, a share to my group was applied or dismissed): the count and the lists read again
        skillsChanged.emit()
        return
      }
      if (ev.data.code === 'room_alerts_changed') {
        // my notification settings changed (here or on another device): every room's level and my quiet hours come with
        // the rooms list (the bell, the sound, the muted marks follow)
        void useRooms.getState().loadRooms()
        return
      }
      if (ev.data.code === 'engine_choice_changed') {
        // the admin changed who may pick the engine or which engines are on: show / hide the picker without a reload
        void useSession.getState().refreshMe()
        void useEngines.getState().load(true)
        // an AI connection was added or lost: the "no AI" banner follows
        void useAiAccess.getState().load(true)
        enginesChanged.emit()
        return
      }
      if (ev.data.code === 'browser_policy_changed') {
        // an admin changed whether people may turn on "Allow all websites": Settings > AI browser follows, and the desktop
        // app re-reads the policy from the team server itself when the setting is read (it never takes it from here)
        void useSession.getState().refreshMe()
        void browserSettingsBridge()?.get().catch(() => null)
        return
      }
      if (ev.data.code === 'team_chat_changed') {
        // an admin turned the team's chat on or off: the rail, the tabs and the room entry points follow (GET /api/me),
        // and the rooms list, which the server gives without general rooms and DMs while it is off
        // (docs/decisions/20261213-team-chat-switch.md), is read again, so ON brings every room back at once
        void useSession.getState().refreshMe()
        void useRooms.getState().loadRooms()
        return
      }
      if (ev.data.code === 'auto_mode_changed') {
        // auto mode changed (mine in another window, or the team value): the composer's pill follows (GET /api/me)
        void useSession.getState().refreshMe()
        return
      }
      if (ev.data.code === 'web_access_changed') {
        // my "Allow all websites" for the AI's web reads changed (Settings in another window, an address card, the team
        // turning it off): Settings > AI browser follows, and the desktop app re-reads GET /api/me itself when the setting is
        // read (it follows an off, never an on)
        void useSession.getState().refreshMe()
        void browserSettingsBridge()?.get().catch(() => null)
        return
      }
      if (ev.data.code === 'team_icon_changed') {
        // an admin set or removed the team logo: the rail's logo follows (GET /api/me carries its version); the tab
        // icon stays the product's
        void useSession.getState().refreshMe()
        return
      }
      if (ev.data.code === 'profile_changed' || ev.data.code === 'my_profile_changed') {
        // someone changed their name, title, status or photo (routes/people.ts): the people list (when a screen has read
        // it) follows, and my own account when it was me (another window or device), quietly: the notice carries no text
        if (ev.data.code === 'my_profile_changed') void useSession.getState().refreshMe()
        if (usePeople.getState().loaded) void usePeople.getState().load(true)
        return
      }
      if (ev.data.code === 'project_people_changed') {
        for (const id of ev.data.message.split(',')) if (id) projectPeopleChanged.emit(id)
        return
      }
      if (ev.data.code === 'guest_file_limit_changed') {
        // an admin changed the largest file a guest may send in a chat: this guest's room box follows (Me.team.uploadMaxBytes)
        void useSession.getState().refreshMe()
        return
      }
      if (ev.data.code === 'speech_changed') {
        // an admin turned voice input on or off: the composer shows or hides the mic (Me.team.voiceInput)
        void useSession.getState().refreshMe()
        return
      }
      if (ev.data.code === 'locale_changed') {
        // the team default or this person's language changed (admin, another window): switch without a reload
        void useSession.getState().refreshMe()
        return
      }
      if (ev.data.code === 'owner_changed') {
        // 팀장 넘기기 (docs/DECISIONS.md "W6"): to the old and the new owner, every tab. The role is read again, then what
        // follows from it (the handover card and flag, the welcome steps); the window that pressed [넘기기] said it already
        void useSession.getState().refreshMe().then(() => {
          void useHandover.getState().load(true).catch(() => {})
          if (useWelcome.getState().loaded) void useWelcome.getState().load(true).catch(() => {})
        })
        if (!transferredHere()) say({ level: 'info', text: ev.data.message })
        return
      }
      if (ev.data.code === 'owner_lead_joined') {
        // someone joined with my lead link: Home's card and the Inbox follow; the desktop app tells it (the owner may be
        // away for days, so the phone gets a push too, from the server)
        void useHandover.getState().load(true).catch(() => {})
        if (!meta.replay) desktop()?.notify({ title: PRODUCT.displayName, body: ev.data.message, tag: 'handover-lead', open: '/' })
        return
      }
      if (ev.data.code === 'access_changed') {
        // the server sends what changed in words (`access`: each folder by its name, a project's folder by the project's
        // name, gained / lost / changed; QA audit 12-02 B4), and nothing to say to the person who made the change
        // (`self`: a project they just made). An older server sends the paths only (`message`)
        const words = accessChangedText(t, ev.data.access, ev.data.message)
        if (words) say({ level: 'info', text: words })
        accessChanged.emit()
        // shared project chats follow their project's people: the list is read again (one I can see again comes back;
        // the server already told me which ones I lost)
        void useChats.getState().loadChats(true).catch(() => {})
        return
      }
      if (ev.data.code === 'browser_ask' && ev.data.link) {
        // one of my own MCP apps waits for my OK to open a site in my browser (connectors/remote-mcp/browser.ts): the
        // message is the app's name only, the sentence is said here in my language
        const link = ev.data.link
        say({ level: 'info', text: t('notice.browserAsk', { name: ev.data.message }), action: { label: t('notice.open'), run: () => navigateTo(link) } })
        return
      }
      if (ev.data.link) {
        // team skills: a change (owner and admins: open its version history; a deleted file: open 파일 › 휴지통, or
        // the chats' /trash in a notice from before), a suggestion to review, a review result
        const link = ev.data.link
        const toTrash = link === FILES_TRASH || link.startsWith('/trash')
        const label = ev.data.code === 'skill_changed' ? (toTrash ? t('notice.open') : t('notice.openHistory')) : ev.data.code.startsWith('skill_') ? t('notice.openSkills') : t('notice.open')
        if (ev.data.code.startsWith('skill_')) skillsChanged.emit()
        // not sticky: it would sit over the composer; the same changes and suggestions stay on the 팀 스킬 screen
        say({ level: ev.data.level, text: ev.data.message, action: { label, run: () => navigateTo(link) } })
        return
      }
      say({ level: ev.data.level, text: ev.data.message, sticky: ev.data.level === 'error' })
      return
    case 'browser.call':
      relay?.handleCall(ev.data.call)
      return
    case 'browser.cancel':
      relay?.cancel(ev.data.callId)
      return
    case 'local.call':
      localRelay?.handleCall(ev.data.call)
      return
    case 'local.cancel':
      localRelay?.cancel(ev.data.callId)
      return
    case 'chrome.computer':
      void answerComputerAsk(ev.data.ask, ev.at, (f) => client?.send(f), meta.replay)
      return
    case 'navFolders.changed':
      navFoldersChanged.emit(ev.data.kind)
      return
    case 'session.ended':
      // after the person's own sign-out in this window the event (or the 4401 close) can still arrive: keep that screen
      if (useSession.getState().status.kind === 'signed-in') {
        // a guest whose account was turned off: the sign-in page says they are no longer in the team (not "signed out
        // elsewhere"); docs/DECISIONS.md "Guests: only what they were invited to"
        const st = useSession.getState().status
        const me = st.kind === 'signed-in' ? st.me : null
        if (ev.data.reason === 'disabled' && isGuestMe(me)) {
          // whether they left their place themselves or were taken out is the server's to say (the 401's params.guest):
          // asked first, so the screen never says "no longer in" for a moment before "You left" (QA TC-3225)
          const team = me!.team.name
          // (the link closing right after may have signed out as "expired" meanwhile: this event knows better)
          const still = () => { const st = useSession.getState().status; return st.kind === 'signed-in' || (st.kind === 'signed-out' && (st.reason === 'expired' || st.reason === 'ended')) }
          api.call(API.me).then(
            () => { if (still()) useSession.getState().signedOut('removed', team) },
            (e) => { if (!still()) return; const g = guestRemoval(e); useSession.getState().signedOut(g?.how ?? 'removed', g?.team ?? team) },
          )
        }
        else useSession.getState().signedOut('ended')
      }
      return
  }
}

/** the live link's own restart after a 4428 that /api/me answered as complete (tests replace it) */
export const liveRestart = { run: () => { stopLive(); startLive() } }
/** when the link was last restarted that way: at most once a minute, so a server that keeps refusing never loops */
let restartedAt = 0
export function resetLiveRestartForTests() { restartedAt = 0 }

/** The live link refused this sign-in (4401, or 4428: a step left): ask the server who this is first, never "session
 * expired" on a guess. A sign-in that really ended answers 401 and load() shows the sign-in page. One that has a step
 * left (a forced password change) answers /api/me and the app shows
 * that step. A server that now runs another version than this page started with may have a step this page does not
 * know: the page loads again (lib/pageVersion.ts). After 4428 a sign-in /api/me takes as complete (the step was done
 * meanwhile) is never signed out: the link opens again. Only a 4401 for a complete sign-in on the same version is signed
 * out here as "expired". */
export async function afterLinkSignedOut(code?: number): Promise<void> {
  await useSession.getState().load().catch(() => {})
  const now = useSession.getState().status
  if (now.kind !== 'signed-in') return
  const version = now.me.server?.version
  if (pageServerChanged(version) && reloadForServer(version!, keepUnsentAsDrafts)) return
  if (now.me.user.mustChangePassword) return
  if (code === WsClose.signInStep) {
    const at = Date.now()
    if (at - restartedAt >= 60_000) { restartedAt = at; liveRestart.run() }
    return
  }
  useSession.getState().signedOut('expired')
}

export function startLive() {
  if (client) return
  client = new RealtimeClient({
    baseUrl: defaultWsBase(),
    windowId,
    pane: () => desktop()?.browser.version ?? 0,
    device: () => desktop()?.device,
    renewWindowId,
    createSocket: (url, protocols) => new WebSocket(url, protocols) as never,
    // a large browser.result or local.result by POST: a relayed team refuses a socket message over 4 MB
    // (docs/decisions/20261223-large-frames-over-http.md)
    postFrame: (json) => api.call(API.wsFrame, { body: JSON.parse(json) as ClientFrame }).then(() => true, () => false),
    onEvent: dispatch,
    onReload: (reason) => {
      // the rooms left a moment ago may have missed events: read again when opened (also when no screen that reads the
      // rooms again is up: components/rooms/useRoomsSync)
      useRooms.getState().forgetKept()
      void useChats.getState().reloadAll()
      void useDeckBuilds.getState().reloadAll()
      void useSession.getState().refreshMe() // a language change may have happened while we were away
      reloadAsked.emit(reason)
    },
    // who is online or away (docs/DECISIONS.md "접속 상태"): the whole list after each hello, then changes
    onPresence: (f) => usePresence.getState().apply(f),
    // someone else writing in a room's or thread's box (docs/DECISIONS.md "입력 중 표시")
    onTyping: (f) => useTyping.getState().apply(f),
    onState: (s: ConnState, code?: number) => {
      useUi.getState().setConn(s)
      // the server out of reach for a while: the dots would be guesses (the list comes again after the next hello)
      if (s === 'offline' || s === 'signed-out') usePresence.getState().clear()
      // a "stopped" may have been missed while the link was down: nobody stays "typing" on a guess
      if (s !== 'open') useTyping.getState().clear()
      // session.ended (handled above) comes before the close and already says why
      if (s === 'signed-out' && useSession.getState().status.kind === 'signed-in') void afterLinkSignedOut(code)
    },
    onHello: ({ serverVersion }) => {
      // the server takes a window that has just connected as in use: say how this one is
      activity?.connected()
      // ...and knows nothing of what it shows (lib/lookingAt.ts): the current screen once more
      lookingConnected()
      // a change of my waiting messages may have been missed while the link was down: read them again
      useSendQueue.getState().refreshAll()
      serverHello(serverVersion)
    },
  })
  relay = new BrowserRelay((f) => client?.send(f))
  localRelay = new LocalRelay((f) => client?.send(f))
  // the desktop app's "Connect a program" window is waiting: said in this window too
  stopAsking?.()
  stopAsking = watchLocalAsking()
  activity = startActivity((state) => client?.send({ type: 'presence', state }), desktop()?.systemActivity?.onChange, !!desktop())
  // this window's "typing" in a room's box (lib/roomTyping.ts decides when; dropped while disconnected)
  setTypingOut((roomId, threadRootId, typing) => client?.send({ type: 'room.typing', roomId, threadRootId, typing }))
  // what this window shows now, for the AI's looking_at tool (lib/lookingAt.ts decides when; never queued)
  setLookingOut((f) => client?.send(f) ?? false)
  client.start()
  // neither the session markers nor the room sound ever stop the live updates
  try { startSessionMarkers() } catch { /* no markers' extras in this window */ }
  try { startRoomSound() } catch { /* no sound in this window */ }
  window.addEventListener('online', nudge)
  window.addEventListener('offline', lost)
  document.addEventListener('visibilitychange', onVisible)
}

const nudge = () => client?.nudge()
const lost = () => client?.lost()
const onVisible = () => document.visibilityState === 'visible' && client?.nudge()

export function stopLive() {
  stopRoomSound()
  stopSessionMarkers()
  activity?.detach()
  activity = null
  client?.stop()
  client = null
  relay = null
  localRelay = null
  stopAsking?.()
  stopAsking = null
  usePresence.getState().clear()
  useTyping.getState().clear()
  setTypingOut(() => {})
  setLookingOut(null)
  window.removeEventListener('online', nudge)
  window.removeEventListener('offline', lost)
  document.removeEventListener('visibilitychange', onVisible)
}
