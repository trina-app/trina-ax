// The few extension APIs this extension uses, typed by hand (no @types/chrome dependency). Only what the code calls;
// Manifest V3 promise forms.

declare namespace chrome {
  export interface Event<F extends (...args: any[]) => any> {
    addListener(f: F): void
    removeListener(f: F): void
  }

  export namespace runtime {
    interface MessageSender { id?: string; url?: string; tab?: tabs.Tab }
    const id: string
    const lastError: { message?: string } | undefined
    function getManifest(): { version: string; name: string }
    function getURL(path: string): string
    function sendMessage<T = unknown>(message: unknown): Promise<T>
    /** one message to a native messaging host (Chrome starts it, for the ids its manifest allows only) */
    function sendNativeMessage(application: string, message: unknown): Promise<unknown>
    /** a port to a native messaging host that stays open (the side panel's local engines: one per run) */
    interface Port {
      postMessage(message: unknown): void
      disconnect(): void
      readonly onMessage: Event<(message: any) => void>
      readonly onDisconnect: Event<(port: Port) => void>
    }
    function connectNative(application: string): Port
    /** the computer's system (the popup offers the standalone setup only where it works) */
    function getPlatformInfo(): Promise<{ os: 'mac' | 'win' | 'linux' | 'cros' | 'android' | 'openbsd' | 'fuchsia'; arch: string }>
    /** the page Chrome opens after the extension is removed (how to remove the local helper too) */
    function setUninstallURL(url: string): Promise<void>
    const onMessage: Event<(message: any, sender: MessageSender, sendResponse: (r?: unknown) => void) => boolean | void>
    /** a long-lived channel from an extension page (the side panel) to the worker: its end tells the page closed */
    interface Port { name: string; sender?: MessageSender; postMessage(m: unknown): void; disconnect(): void; onDisconnect: Event<(p: Port) => void>; onMessage: Event<(m: any, p: Port) => void> }
    function connect(o?: { name?: string }): Port
    const onConnect: Event<(p: Port) => void>
    const onStartup: Event<() => void>
    const onInstalled: Event<(details: { reason: string }) => void>
    /** Chrome downloaded a newer version: it is applied when the worker stops, or at once by reload() */
    const onUpdateAvailable: Event<(details: { version: string }) => void>
    function reload(): void
  }

  export namespace i18n {
    function getMessage(name: string, substitutions?: string | string[]): string
    function getUILanguage(): string
  }

  export namespace storage {
    interface Area {
      get(keys?: string | string[] | null): Promise<Record<string, any>>
      set(items: Record<string, unknown>): Promise<void>
      remove(keys: string | string[]): Promise<void>
    }
    const local: Area
    const session: Area
  }

  export namespace alarms {
    interface Alarm { name: string }
    function create(name: string, info: { periodInMinutes?: number; delayInMinutes?: number }): Promise<void>
    const onAlarm: Event<(alarm: Alarm) => void>
  }

  export namespace permissions {
    interface Permissions { origins?: string[]; permissions?: string[] }
    function request(p: Permissions): Promise<boolean>
    function contains(p: Permissions): Promise<boolean>
    function remove(p: Permissions): Promise<boolean>
    const onAdded: Event<(p: Permissions) => void>
    const onRemoved: Event<(p: Permissions) => void>
  }

  /** optional permission `history` (docs/decisions/20261129-browser-history-search.md): undefined until granted */
  export namespace history {
    interface HistoryItem { id: string; url?: string; title?: string; lastVisitTime?: number; visitCount?: number; typedCount?: number }
    interface VisitItem { id: string; visitId: string; visitTime?: number; transition: string }
    function search(q: { text: string; startTime?: number; endTime?: number; maxResults?: number }): Promise<HistoryItem[]>
    function getVisits(d: { url: string }): Promise<VisitItem[]>
  }

  /** optional permission `sessions`: the tabs and windows closed recently (undefined until granted) */
  export namespace sessions {
    interface Session { lastModified: number; tab?: { url?: string; title?: string; incognito?: boolean }; window?: { incognito?: boolean; tabs?: { url?: string; title?: string; incognito?: boolean }[] } }
    function getRecentlyClosed(f?: { maxResults?: number }): Promise<Session[]>
  }

  export namespace identity {
    /** the Google account the profile is signed in to; empty strings without the identity.email permission */
    function getProfileUserInfo(o?: { accountStatus?: 'SYNC' | 'ANY' }): Promise<{ email: string; id: string }>
  }

  export namespace action {
    function setBadgeText(d: { text: string }): Promise<void>
    function setBadgeBackgroundColor(d: { color: string }): Promise<void>
    function setTitle(d: { title: string }): Promise<void>
    function setPopup(d: { popup: string }): Promise<void>
  }

  /** Chrome's side panel (Chrome 114+; open() 116+) */
  export namespace sidePanel {
    function setPanelBehavior(b: { openPanelOnActionClick: boolean }): Promise<void>
    function open(o: { windowId?: number; tabId?: number }): Promise<void>
    function setOptions(o: { path?: string; enabled?: boolean; tabId?: number }): Promise<void>
  }

  export namespace commands {
    const onCommand: Event<(command: string, tab?: tabs.Tab) => void>
    /** the extension's commands with the key Chrome assigned ('' when none: taken by Chrome or another extension) */
    function getAll(): Promise<{ name?: string; shortcut?: string; description?: string }[]>
  }

  export namespace tabs {
    /** without the "tabs" permission url / title are present only for origins the extension has access to */
    interface Tab {
      id?: number
      windowId: number
      groupId: number
      active: boolean
      index: number
      openerTabId?: number
      url?: string
      pendingUrl?: string
      status?: string
      pinned?: boolean
      title?: string
    }
    const TAB_ID_NONE: number
    function get(id: number): Promise<Tab>
    function getCurrent(): Promise<Tab | undefined>
    function query(q: { active?: boolean; currentWindow?: boolean; lastFocusedWindow?: boolean; groupId?: number; windowId?: number }): Promise<Tab[]>
    function create(p: { url?: string; active?: boolean; windowId?: number; index?: number; openerTabId?: number }): Promise<Tab>
    function update(id: number, p: { active?: boolean; url?: string }): Promise<Tab>
    function remove(id: number | number[]): Promise<void>
    /** the main language of a tab's page ("ko", "und" when unknown); needs access to it (activeTab after a click) */
    function detectLanguage(tabId: number): Promise<string>
    function group(o: { tabIds: number | number[]; groupId?: number; createProperties?: { windowId?: number } }): Promise<number>
    function ungroup(tabIds: number | number[]): Promise<void>
    /** a picture of a window's visible tab (needs activeTab or access to its site) */
    function captureVisibleTab(windowId?: number, o?: { format?: 'png' | 'jpeg'; quality?: number }): Promise<string>
    const onActivated: Event<(info: { tabId: number; windowId: number }) => void>
    const onCreated: Event<(tab: Tab) => void>
    const onRemoved: Event<(tabId: number, info: { windowId: number; isWindowClosing: boolean }) => void>
    const onUpdated: Event<(tabId: number, change: { url?: string; status?: string; groupId?: number }, tab: Tab) => void>
  }

  export namespace tabGroups {
    type Color = 'grey' | 'blue' | 'red' | 'yellow' | 'green' | 'pink' | 'purple' | 'cyan' | 'orange'
    interface TabGroup { id: number; title?: string; color: Color; windowId: number; collapsed: boolean }
    const TAB_GROUP_ID_NONE: number
    function get(id: number): Promise<TabGroup>
    function query(q: { title?: string; windowId?: number }): Promise<TabGroup[]>
    function update(id: number, p: { title?: string; color?: Color; collapsed?: boolean }): Promise<TabGroup>
    const onRemoved: Event<(group: TabGroup) => void>
  }

  export namespace windows {
    interface Window { id?: number; type?: string; focused: boolean; state?: string }
    function getLastFocused(o?: { windowTypes?: string[] }): Promise<Window>
    function getAll(o?: { windowTypes?: string[] }): Promise<Window[]>
    function create(o?: { url?: string; focused?: boolean; type?: string; state?: string; width?: number; height?: number }): Promise<Window & { tabs?: tabs.Tab[] }>
    function get(id: number): Promise<Window>
    function getCurrent(): Promise<Window>
    function remove(id: number): Promise<void>
    function update(id: number, o: { focused?: boolean; drawAttention?: boolean; state?: string }): Promise<Window>
    const onRemoved: Event<(windowId: number) => void>
    /** -1 (WINDOW_ID_NONE): no Chrome window has the focus */
    const onFocusChanged: Event<(windowId: number) => void>
  }

  // `debugger` is a reserved word: declared under another name and exported as chrome.debugger
  export { debugger_ as debugger }
  export namespace debugger_ {
    interface Debuggee { tabId?: number; targetId?: string; extensionId?: string }
    /** a child target (an out-of-process frame or a worker) reached through Target.setAutoAttach flatten */
    interface DebuggerSession extends Debuggee { sessionId?: string }
    interface TargetInfo { type: string; id: string; tabId?: number; url: string; title: string; attached: boolean }
    function attach(target: Debuggee, version: string): Promise<void>
    function detach(target: Debuggee): Promise<void>
    function sendCommand(target: DebuggerSession, method: string, params?: Record<string, unknown>): Promise<any>
    function getTargets(): Promise<TargetInfo[]>
    const onEvent: Event<(source: DebuggerSession, method: string, params?: any) => void>
    const onDetach: Event<(source: Debuggee, reason: string) => void>
  }
}

interface NavigatorUAData {
  brands?: { brand: string; version: string }[]
  platform?: string
  mobile?: boolean
}
interface Navigator {
  userAgentData?: NavigatorUAData
  brave?: unknown
}
