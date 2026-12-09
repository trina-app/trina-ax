// Preload of the desktop app's own screens (welcome / team list, the host strip, the browser pane toolbar and the run card), served from the
// mycel-ui:// scheme. The main process answers each channel only for the view it belongs to (main/main.ts registerIpc).
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'

const on = (channel: string) => (cb: (payload: any) => void) => {
  const handler = (_e: IpcRendererEvent, payload: unknown) => cb(payload)
  ipcRenderer.on(channel, handler)
  return () => {
    ipcRenderer.off(channel, handler)
  }
}

contextBridge.exposeInMainWorld('mycelUi', {
  strings: () => ipcRenderer.sendSync('ui:strings'),
  onLocale: on('ui:locale'),
  setLocale: (locale: string) => ipcRenderer.send('ui:set-locale', String(locale)),
  welcome: {
    state: () => ipcRenderer.invoke('ui:welcome-state'),
    onState: on('ui:welcome-state'),
    add: (address: string, confirmed?: boolean) => ipcRenderer.invoke('ui:add-team', String(address), confirmed === true),
    openLink: (kind: string) => ipcRenderer.send('ui:open-link', String(kind)),
    answerLink: (yes: boolean, host: string) => ipcRenderer.invoke('ui:link-answer', yes === true, String(host)),
    linkShown: (id: number) => ipcRenderer.send('ui:link-shown', Number(id)),
    cancelWake: () => ipcRenderer.send('ui:cancel-wake'),
    open: (id: string) => ipcRenderer.send('ui:open-team', String(id)),
    remove: (id: string) => ipcRenderer.invoke('ui:remove-team', String(id)),
    back: () => ipcRenderer.send('ui:back'),
    retry: () => ipcRenderer.send('ui:retry'),
    leftOffline: () => ipcRenderer.send('ui:offline-left'),
  },
  // "Create a team for free" (main/create-team.ts): the screen says which button, the main process does the rest
  create: {
    start: () => ipcRenderer.send('ui:create-start'),
    signIn: () => ipcRenderer.send('ui:create-signin'),
    google: () => ipcRenderer.send('ui:create-google'),
    sendCode: (email: string) => ipcRenderer.send('ui:create-send-code', String(email)),
    verify: (code: string) => ipcRenderer.send('ui:create-verify', String(code)),
    verifyMfa: (code: string) => ipcRenderer.send('ui:create-verify-mfa', String(code)),
    otherEmail: () => ipcRenderer.send('ui:create-other-email'),
    cancel: () => ipcRenderer.send('ui:create-cancel'),
    submit: (name: string, slug: string, agreedAt: number) => ipcRenderer.send('ui:create-submit', String(name), String(slug), Number(agreedAt)),
    act: (kind: string) => ipcRenderer.send('ui:create-act', String(kind)),
  },
  hostbar: {
    state: () => ipcRenderer.invoke('ui:hostbar-state'),
    onState: on('ui:hostbar'),
    teams: () => ipcRenderer.send('ui:hostbar-teams'),
  },
  find: {
    state: () => ipcRenderer.invoke('ui:find-state'),
    onOpen: on('ui:find-open'),
    onResult: on('ui:find-result'),
    query: (text: string) => ipcRenderer.send('ui:find-query', String(text)),
    step: (forward: boolean) => ipcRenderer.send('ui:find-step', forward !== false),
    close: () => ipcRenderer.send('ui:find-close'),
  },
  pane: {
    state: () => ipcRenderer.invoke('ui:pane-state'),
    onState: on('ui:pane-state'),
    onPrompts: on('ui:pane-prompts'),
    onActivity: on('ui:pane-activity'),
    onActivityReset: on('ui:pane-activity-reset'),
    onSites: on('ui:pane-sites'),
    navigate: (url: string) => ipcRenderer.send('ui:pane-navigate', String(url)),
    history: (dir: 'back' | 'forward' | 'reload') => ipcRenderer.send('ui:pane-history', dir),
    newTab: () => ipcRenderer.send('ui:pane-new-tab'),
    select: (id: string) => ipcRenderer.send('ui:pane-select', String(id)),
    closeTab: (id: string) => ipcRenderer.send('ui:pane-close-tab', String(id)),
    close: () => ipcRenderer.send('ui:pane-close'),
    openExternal: () => ipcRenderer.send('ui:pane-open-external'),
    stop: () => ipcRenderer.send('ui:pane-stop'),
    answer: (id: string, decision: 'once' | 'always' | 'deny') => ipcRenderer.send('ui:pane-answer', { id: String(id), decision }),
    toolbarHeight: (h: number) => ipcRenderer.send('ui:pane-toolbar-height', Number(h)),
    width: () => ipcRenderer.invoke('ui:pane-width'),
    onWidth: on('ui:pane-width'),
    drag: (phase: 'start' | 'move' | 'end' | 'reset', edgeX?: number) => ipcRenderer.send('ui:pane-drag', String(phase), edgeX === undefined ? undefined : Number(edgeX)),
    resizeKey: (key: string, shift: boolean) => ipcRenderer.send('ui:pane-resize-key', String(key), shift === true),
    sites: () => ipcRenderer.invoke('ui:pane-sites'),
    removeSite: (host: string) => ipcRenderer.send('ui:pane-site-remove', String(host)),
    clearSites: () => ipcRenderer.send('ui:pane-sites-clear'),
    setSiteAccess: (v: 'ask' | 'all') => ipcRenderer.send('ui:pane-site-access', v === 'all' ? 'all' : 'ask'),
  },
  // the run card and the folder panel (ui/terminal.ts, main/terminal.ts)
  term: {
    state: () => ipcRenderer.invoke('ui:term-state'),
    onState: on('term:state'),
    onMoment: on('term:moment'),
    /** the folder panel's page: the tallest its card can be where it is now */
    onPanelRoom: on('term:panel-room'),
    chooseFolder: () => ipcRenderer.send('ui:term-folder'),
    copy: (text: string) => ipcRenderer.send('ui:term-copy', String(text)),
    /** `shown`: the exact line the card showed (main takes the answer only for that line); `always`: the rules the card
     * showed for Always allow, exactly */
    answer: (id: string, yes: boolean, shown: string, always?: string[]) => ipcRenderer.send('ui:term-answer', String(id), yes === true, String(shown), ...(Array.isArray(always) ? [always.map(String)] : [])),
    /** Escape on the card: Don't run (main takes it once the question has been on the screen a moment, moves or not) */
    escape: (id: string, shown: string) => ipcRenderer.send('ui:term-escape', String(id), String(shown)),
    folderChoice: (id: string, shown: string, choice: string) => ipcRenderer.send('ui:term-folder-choice', String(id), String(shown), String(choice)),
    folderPick: (id: string, shown: string) => ipcRenderer.send('ui:term-folder-pick', String(id), String(shown)),
    folderNew: (id: string, shown: string) => ipcRenderer.send('ui:term-folder-new', String(id), String(shown)),
    /** the run card's "자동 모드로 바꾸기": the mode sheet in front of the card (main checks the head question and its line) */
    autoMode: (id: string, shown: string) => ipcRenderer.send('ui:term-auto-mode', String(id), String(shown)),
    size: (h: number) => ipcRenderer.send('ui:term-size', Number(h)),
    panelClose: () => ipcRenderer.send('ui:term-panel-close'),
    panelSize: (h: number) => ipcRenderer.send('ui:term-panel-size', Number(h)),
    openChat: (chatId: string) => ipcRenderer.send('ui:term-open-chat', String(chatId)),
    stop: (id: string) => ipcRenderer.send('ui:term-stop', String(id)),
    linkAnswer: (choice: string) => ipcRenderer.send('ui:term-link-answer', String(choice)),
    unlink: () => ipcRenderer.send('ui:term-unlink'),
    /** the folder panel's Open in Finder / Explorer / Files: the linked folder as the app knows it */
    reveal: () => ipcRenderer.send('ui:term-reveal'),
    claudeOpen: (id: string) => ipcRenderer.send('ui:term-claude-open', String(id)),
    /** the folder panel's sub-agent: the team page opens its step */
    agentOpen: (id: string) => ipcRenderer.send('ui:term-agent-open', String(id)),
    syncMedia: () => ipcRenderer.send('ui:term-sync-media'),
    /** GitHub mode: the repository picked on the card ("owner/name"), with the line the card showed */
    pickRepo: (id: string, shown: string, full: string) => ipcRenderer.send('ui:term-pick-repo', String(id), String(shown), String(full)),
    /** GitHub mode: the synced line's quiet "use a GitHub repository instead" */
    useGitHub: () => ipcRenderer.send('ui:term-use-github'),
    /** GitHub mode: an admin's "Switch back to normal sync" */
    resetGitHub: () => ipcRenderer.send('ui:term-reset-github'),
  },
})
