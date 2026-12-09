// Preload of the team page (sandboxed, contextIsolation). Exposes window.mycelDesktop (shared/src/desktop-bridge.ts)
// and nothing else: browser relay functions, pane open/close/state, connection state, notifications (a click opens the
// address the page named; Settings › Notifications' test notification), downloads (a notice when one ends, Show in folder by its number), what the Mac's share menu brought (take, done), the dock badge, the window's focus, a picture put on the clipboard (이미지 복사), team list and the teams menu, and
// a connector sign-in's one-time return address (its port only), apps on this computer (calls, Stop, setting values in; never the confirm), Settings > AI browser (read the site setting, back to asking, remove / clear always-allowed sites; "all" only asks the
// main process, which shows its own confirmation dialog).
// The main process re-checks every call: top frame only, team origin only (main/main.ts, common/trust.ts).
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { DesktopBridge } from '@mycel/shared/desktop-bridge'
import { keepPageFocus } from '../common/keyboard-focus'

// constants come from the main process: this preload stays free of shared runtime code (zod etc.)
const info = ipcRenderer.sendSync('bridge:info') as { global: string; bridgeVersion: number; appVersion: string; platform: DesktopBridge['platform']; store?: boolean; workFiles?: number; workFilesWide?: number; downloads?: boolean; localApps?: number; dictation?: number; dictationScope?: string; googleSignIn?: number; paneVersion?: number; chromeProfiles?: number; chromeLocal?: number; locale?: string | null; shareIn?: number; terminalRules?: number; terminalChat?: number; checkpoints?: number; device?: { name?: unknown; osVersion?: unknown; computer?: unknown } } | null

const on = (channel: string) => (cb: (payload: any) => void) => {
  const handler = (_e: IpcRendererEvent, payload: unknown) => cb(payload)
  ipcRenderer.on(channel, handler)
  return () => {
    ipcRenderer.off(channel, handler)
  }
}

const bridge: DesktopBridge = {
  bridgeVersion: info?.bridgeVersion ?? 0,
  appVersion: info?.appVersion ?? '0.0.0',
  platform: info?.platform ?? 'darwin',
  store: info?.store === true,
  // the app's language when someone chose one (the page checks it like any language it reads)
  ...(typeof info?.locale === 'string' ? { locale: info.locale } : {}),
  // this computer for the team server (main/device-info.ts): a plain name, the system's version, the computer's id
  ...(info?.device && typeof info.device.name === 'string' && typeof info.device.osVersion === 'string'
    ? { device: { name: info.device.name, osVersion: info.device.osVersion, ...(typeof info.device.computer === 'string' ? { computer: info.device.computer } : {}) } }
    : {}),
  browser: {
    // the in-app browser's tools since DESKTOP_BRIDGE_VERSION 1 (BROWSER_BRIDGE_VERSION: file_upload)
    version: info?.paneVersion ?? 0,
    run: (call) => ipcRenderer.invoke('bridge:browser-run', call),
    cancel: (callId) => ipcRenderer.send('bridge:browser-cancel', String(callId)),
  },
  pane: {
    open: () => ipcRenderer.send('bridge:pane', 'open'),
    close: () => ipcRenderer.send('bridge:pane', 'close'),
    toggle: () => ipcRenderer.send('bridge:pane', 'toggle'),
    getState: () => ipcRenderer.invoke('bridge:pane-state'),
    onState: on('bridge:pane-state'),
  },
  connection: {
    get: () => ipcRenderer.invoke('bridge:connection'),
    onChange: on('bridge:connection'),
  },
  notify: (n) => ipcRenderer.send('bridge:notify', { title: String(n?.title ?? ''), body: String(n?.body ?? ''), tag: n?.tag === undefined ? undefined : String(n.tag), open: n?.open === undefined ? undefined : String(n.open), read: n?.read === undefined ? undefined : String(n.read) }),
  testNotify: () => ipcRenderer.invoke('bridge:notify-test'),
  onOpen: on('bridge:open'),
  onRead: on('bridge:read'),
  setBadgeCount: (n, dot) => ipcRenderer.send('bridge:badge', Number(n), dot === true),
  focus: {
    get: () => ipcRenderer.invoke('bridge:focus'),
    onChange: on('bridge:focus'),
  },
  systemActivity: { onChange: on('bridge:system-activity') },
  openTeams: () => ipcRenderer.send('bridge:open-teams'),
  teamMenu: () => ipcRenderer.send('bridge:team-menu'),
  hostLine: (drawn) => ipcRenderer.send('bridge:host-line', drawn === true),
  setLocale: (locale) => ipcRenderer.send('bridge:set-locale', String(locale)),
  setTheme: (theme) => ipcRenderer.send('bridge:set-theme', String(theme)),
  folderProblem: (name) => ipcRenderer.invoke('bridge:folder-problem', String(name)),
  copyImage: (png) => ipcRenderer.invoke('bridge:copy-image', png instanceof Uint8Array ? png : new Uint8Array(0)),
  // downloads go straight into the Downloads folder once the page listens (it shows the notice); not in the Mac App
  // Store build. The page names a download by its number, never a path
  ...(info?.downloads
    ? {
        downloads: {
          onDone: (cb: (d: { id: number; name: string; ok: boolean }) => void) => {
            const off = on('bridge:download')(cb)
            ipcRenderer.send('bridge:downloads-ready')
            return off
          },
          show: (id: number) => ipcRenderer.send('bridge:download-show', Number(id)),
        },
      }
    : {}),
  // the terminal's "Always allow" rules of the signed-in person on this computer (main/terminal.ts): list and remove only
  ...(info?.terminalRules
    ? {
        terminalRules: {
          list: () => ipcRenderer.invoke('bridge:terminal-rules'),
          remove: (id: string) => ipcRenderer.invoke('bridge:terminal-remove-rule', String(id)),
        },
      }
    : {}),
  // the chat's folder chip, the run card's place, the folder panel and a run's output (main.ts bridge:terminal-*): the page
  // never answers a run
  ...(info?.terminalChat
    ? {
        terminalChat: {
          version: info.terminalChat,
          composerBox: (box: unknown) => ipcRenderer.send('bridge:terminal-composer', box && typeof box === 'object' ? { ...(box as object) } : null),
          openFolder: (box: unknown) => ipcRenderer.send('bridge:terminal-panel', box && typeof box === 'object' ? { ...(box as object) } : null),
          chip: () => ipcRenderer.invoke('bridge:terminal-chip'),
          onChip: on('bridge:terminal-chip'),
          output: (callId: string) => ipcRenderer.invoke('bridge:terminal-output', String(callId)),
          // Auto mode's sheet on the app's own card (the page only opens it; the mode chosen comes back)
          autoMode: (o?: unknown) => ipcRenderer.invoke('bridge:terminal-auto-mode', o && typeof o === 'object' ? { ...(o as object) } : {}),
          // the chat's linked folder's Claude Code sessions and one's summary (read-only; nothing leaves the computer here)
          claudeSessions: () => ipcRenderer.invoke('bridge:terminal-claude-sessions'),
          claudeSummary: (id: string) => ipcRenderer.invoke('bridge:terminal-claude-summary', String(id)),
          // recent sessions from any folder (Home), one's summary by its id, linking a chat to that session's own folder
          // (the app takes the folder from the session; the page never names a path), and the folder panel's "open this one"
          recentClaudeSessions: () => ipcRenderer.invoke('bridge:terminal-claude-recent'),
          claudeSummaryById: (id: string) => ipcRenderer.invoke('bridge:terminal-claude-summary-by-id', String(id)),
          linkClaudeSessionFolder: (chatId: string, id: string) => ipcRenderer.invoke('bridge:terminal-claude-link', String(chatId), String(id)),
          onClaudeSessionOpen: (cb: (id: string) => void) => on('bridge:terminal-claude-open')((id) => typeof id === 'string' && cb(id)),
          /** the folder panel's sub-agent: the step of that sub-task (its id: the CLI's tool call id) */
          onAgentStepOpen: (cb: (id: string) => void) => on('bridge:terminal-agent-open')((id) => typeof id === 'string' && id.length <= 100 && cb(id)),
        },
      }
    : {}),
  // Local Claude Code checkpoints (main.ts bridge:checkpoints-*): a turn's diff and Undo in the chat's linked folder; the
  // page names the chat and checkpoint numbers only
  ...(info?.checkpoints
    ? {
        checkpoints: {
          version: info.checkpoints,
          diff: (o: { chatId?: unknown; before?: unknown; after?: unknown }) => ipcRenderer.invoke('bridge:checkpoints-diff', { chatId: String(o?.chatId ?? ''), before: Number(o?.before), after: Number(o?.after) }),
          undo: (o: { chatId?: unknown; before?: unknown; force?: unknown }) => ipcRenderer.invoke('bridge:checkpoints-undo', { chatId: String(o?.chatId ?? ''), before: Number(o?.before), force: o?.force === true }),
        },
      }
    : {}),
  // the Mac's share menu and Windows' Send to (common/share-in.ts): what waits, whole; done by its id; a new one came
  ...(info?.shareIn
    ? {
        shareIn: {
          take: () => ipcRenderer.invoke('bridge:share-take'),
          done: (shareId: string) => ipcRenderer.send('bridge:share-done', String(shareId)),
          onShare: (cb: () => void) => on('bridge:share-in')(() => cb()),
        },
      }
    : {}),
  // "Find work files on this computer": only when the app offers it (not the Mac App Store build); the page names no path
  ...(info?.workFiles
    ? {
        workFiles: {
          version: info.workFiles,
          ...(info.workFilesWide ? { wide: info.workFilesWide } : {}),
          scan: (o?: { wide?: boolean; words?: string[] }) => ipcRenderer.invoke('bridge:work-files-scan', o && typeof o === 'object' ? { wide: o.wide === true, words: Array.isArray(o.words) ? o.words.slice(0, 20).map(String) : [] } : {}),
          stop: () => ipcRenderer.send('bridge:work-files-stop'),
          onProgress: on('bridge:work-files-progress'),
          add: (ids: string[]) => ipcRenderer.invoke('bridge:work-files-add', Array.isArray(ids) ? ids.slice(0, 101).map(String) : []),
          // `onCloud`: the app is getting this file from its cloud first (bridge:work-files-reading, for this id only)
          read: (id: string, o?: { onCloud?: (cloud: any) => void }) => {
            const onCloud = typeof o?.onCloud === 'function' ? o.onCloud : null
            const off = onCloud ? on('bridge:work-files-reading')((p) => { if (p && p.id === String(id) && typeof p.cloud === 'string') onCloud(p.cloud) }) : null
            return ipcRenderer.invoke('bridge:work-files-read', String(id)).finally(() => off?.())
          },
          openSettings: () => ipcRenderer.send('bridge:work-files-settings'),
          pickRoot: (id: 'documents' | 'desktop' | 'downloads') => ipcRenderer.invoke('bridge:work-files-pick', String(id)),
          pickFolder: () => ipcRenderer.invoke('bridge:work-files-pick-folder'),
          ...(info.workFilesWide && info.platform === 'darwin'
            ? {
                fullDisk: {
                  state: () => ipcRenderer.invoke('bridge:work-files-full-disk'),
                  openSettings: () => ipcRenderer.send('bridge:work-files-full-disk-settings'),
                  relaunch: () => ipcRenderer.send('bridge:work-files-relaunch'),
                },
              }
            : {}),
        },
      }
    : {}),
  // apps on this computer (main/local-apps.ts): calls in, answers out; the confirm is the app's own dialog
  ...(info?.localApps
    ? {
        localApps: {
          version: info.localApps,
          run: (call) => ipcRenderer.invoke('bridge:local-run', call),
          cancel: (callId) => ipcRenderer.send('bridge:local-cancel', String(callId)),
          stop: (id) => ipcRenderer.send('bridge:local-stop', String(id)),
          running: () => ipcRenderer.invoke('bridge:local-running'),
          onRunning: on('bridge:local-running'),
          onConfirmed: on('bridge:local-confirmed'),
          onAsking: on('bridge:local-asking'),
          setSettings: (id, values) => ipcRenderer.invoke('bridge:local-settings', String(id), values && typeof values === 'object' ? { ...values } : {}),
          settingNames: (id) => ipcRenderer.invoke('bridge:local-setting-names', String(id)),
          connected: () => ipcRenderer.invoke('bridge:local-connected'),
          forget: (id) => ipcRenderer.invoke('bridge:local-forget', String(id)),
        },
      }
    : {}),
  ...(info?.platform === 'darwin' || info?.platform === 'win32' ? { openMicSettings: () => ipcRenderer.send('bridge:mic-settings') } : {}),
  // voice input on this computer (main/dictation.ts): the page hands over samples and gets words; never a file or a path
  ...(info?.dictation
    ? {
        dictation: {
          version: info.dictation,
          scope: info.dictationScope === 'blocked' ? ('blocked' as const) : ('all' as const),
          check: (language: string) => ipcRenderer.invoke('bridge:dictation-check', String(language)),
          install: (language: string, onProgress?: (percent: number) => void) => {
            const lang = String(language)
            const off = typeof onProgress === 'function' ? on('bridge:dictation-progress')((p) => { if (p && p.language === lang && typeof p.percent === 'number') onProgress(p.percent) }) : null
            return ipcRenderer.invoke('bridge:dictation-install', lang).finally(() => off?.())
          },
          start: (language: string) => ipcRenderer.invoke('bridge:dictation-start', String(language)),
          push: (id: number, samples: Float32Array) => { if (samples instanceof Float32Array) ipcRenderer.send('bridge:dictation-push', Number(id), samples) },
          stop: (id: number) => ipcRenderer.send('bridge:dictation-stop', Number(id)),
          cancel: (id: number) => ipcRenderer.send('bridge:dictation-cancel', Number(id)),
          onEvent: on('bridge:dictation-event'),
        },
      }
    : {}),
  // <app> in Chrome for the person's own AI apps, set up by the app (main/chrome-local.ts): the switch and what it found
  ...(info?.chromeLocal
    ? {
        chromeLocal: {
          get: () => ipcRenderer.invoke('bridge:chrome-local-get'),
          set: (on: boolean) => ipcRenderer.invoke('bridge:chrome-local-set', on === true),
        },
      }
    : {}),
  // app-led linking of the <app> in Chrome extension (main/chrome-profiles.ts): the profiles' names and folders, open
  // one, answer the app's pair request with a code the page made itself, and the notice when a profile linked
  ...(info?.chromeProfiles
    ? {
        chromeProfiles: {
          list: () => ipcRenderer.invoke('bridge:chrome-profiles-list'),
          find: (mark: string) => ipcRenderer.invoke('bridge:chrome-profiles-find', String(mark ?? '')),
          connect: (p: { browser: string; dir: string }) => ipcRenderer.invoke('bridge:chrome-profiles-connect', { browser: String(p?.browser ?? ''), dir: String(p?.dir ?? '') }),
          open: (p: { browser: string; dir: string; page?: boolean }) => ipcRenderer.invoke('bridge:chrome-profiles-open', { browser: String(p?.browser ?? ''), dir: String(p?.dir ?? ''), page: p?.page === true }),
          onPairRequest: (cb: (r: { challenge: string; appProfile?: string }) => Promise<{ code: string } | null>) =>
            on('bridge:chrome-pair-request')((q: { id?: unknown; challenge?: unknown; appProfile?: unknown }) => {
              if (!q || typeof q.id !== 'string' || typeof q.challenge !== 'string') return
              const id = q.id
              const appProfile = typeof q.appProfile === 'string' ? q.appProfile : undefined
              void Promise.resolve()
                .then(() => cb({ challenge: String(q.challenge), ...(appProfile ? { appProfile } : {}) }))
                .then((r) => ipcRenderer.send('bridge:chrome-pair-answer', id, r && typeof r.code === 'string' ? { code: r.code } : null), () => ipcRenderer.send('bridge:chrome-pair-answer', id, null))
            }),
          onLinked: on('bridge:chrome-linked'),
          onProfileKnown: on('bridge:chrome-profile-known'),
        },
      }
    : {}),
  // Sign in with Google: the app takes the code back for the team on screen (main/app-window.ts offerLink); the page
  // only learns that it may offer the button
  ...(info?.googleSignIn ? { googleSignIn: info.googleSignIn } : {}),
  // a connector sign-in's one-time return address on 127.0.0.1 (common/sign-in-return.ts): its port, never its requests
  signInReturn: {
    open: () => ipcRenderer.invoke('bridge:sign-in-return-open'),
    close: (port) => ipcRenderer.send('bridge:sign-in-return-close', Number(port)),
  },
  // a lost owner claim: the app's own create flow asks the console again (main.ts finishSetup); carries nothing
  finishTeamSetup: () => ipcRenderer.send('bridge:finish-team-setup'),
  // a sign-in's one-time code back from the system browser (common/code-return.ts): its port, never its requests
  codeReturn: {
    port: () => ipcRenderer.invoke('bridge:code-return-port'),
    key: () => ipcRenderer.invoke('bridge:code-return-key'),
  },
  browserSettings: {
    get: () => ipcRenderer.invoke('bridge:browser-settings'),
    onChange: on('bridge:browser-settings'),
    setAccess: (v) => ipcRenderer.invoke('bridge:browser-access', v === 'all' ? 'all' : 'ask'),
    removeSite: (host) => ipcRenderer.invoke('bridge:browser-site-remove', String(host)),
    clearSites: () => ipcRenderer.invoke('bridge:browser-sites-clear'),
  },
}

// only the top frame gets the bridge (subframes don't run this preload: nodeIntegrationInSubFrames is off)
if (info) contextBridge.exposeInMainWorld(info.global, bridge)

// the team page keeps its own focused element (the message box) when the window comes back from Cmd-H
// (common/keyboard-focus.ts); a notification's click opens another conversation: the page's own focus there wins
if (info) {
  const kept = keepPageFocus({ win: window, doc: document })
  ipcRenderer.on('bridge:open', () => kept.drop())
}
