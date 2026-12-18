// Where a turn sent from the side panel works (docs/decisions/20261129-chrome-side-panel.md): the tab the person was on
// when they sent it, in the window whose panel sent it. The panel keeps a port open to the worker (its end: the panel
// closed); every send tells the worker the chat and that tab. A call with run.here goes there only while that window's
// panel is still open (else it gets the run's own background window, as before).

interface Target { windowId: number; tabId: number; at: number; url?: string }

/** open panels: port -> its window */
const panels = new Map<chrome.runtime.Port, number>()
/** chat id -> the tab its last panel send was about */
const targets = new Map<string, Target>()

const panelOpenIn = (windowId: number) => [...panels.values()].includes(windowId)

/** The worker's side of a panel's port (name "panel"): only the extension's own panel page. */
export function installPanelPorts(): void {
  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== 'panel' || port.sender?.id !== chrome.runtime.id || !port.sender?.url?.startsWith(chrome.runtime.getURL('panel.html'))) return
    port.onMessage.addListener((m: { type?: string; windowId?: unknown }) => {
      if (m?.type === 'window' && Number.isInteger(m.windowId)) panels.set(port, m.windowId as number)
    })
    port.onDisconnect.addListener(() => {
      const w = panels.get(port)
      panels.delete(port)
      if (w !== undefined && !panelOpenIn(w)) for (const [chat, t] of [...targets]) if (t.windowId === w) {
        targets.delete(chat)
        for (const [k, e] of [...keys]) if (e.chatId === chat) keys.delete(k)
      }
    })
  })
}

/** A panel is about to send a message in `chatId` about the active tab of its window: remember it (bounded). */
export async function notePanelSend(chatId: string, windowId: number): Promise<number | null> {
  // the earlier send's tab is never kept for this one, also when the lookup fails (security review, #1539)
  targets.delete(chatId)
  const [tab] = await chrome.tabs.query({ active: true, windowId }).catch(() => [] as chrome.tabs.Tab[])
  if (tab?.id === undefined) return null
  // its address from the debugger's target list first, as the "This page" chip reads it (panel-worker.ts pageContext):
  // Chrome fills tab.url only for the extension's host permissions (https, localhost), so on any other plain-http site
  // the page the person asked about had no address and its call asked for the site (QA walk, 2026-12-18)
  const target = (await chrome.debugger.getTargets().catch(() => [] as chrome.debugger.TargetInfo[])).find((x) => x.tabId === tab.id && x.type === 'page')
  const url = target?.url || tab.url
  // the page they asked about (the call's page site is this one, not wherever the tab went since)
  targets.set(chatId, { windowId, tabId: tab.id, at: Date.now(), ...(url ? { url } : {}) })
  while (targets.size > 50) targets.delete(targets.keys().next().value!)
  return tab.id
}

/** The panel's tab for a call of this chat with run.here, while that window's panel is open; else null. */
export function panelTargetOf(chatId: string): { windowId: number; tabId: number; url?: string } | null {
  const t = targets.get(chatId)
  if (!t || !panelOpenIn(t.windowId)) return null
  return { windowId: t.windowId, tabId: t.tabId, ...(t.url ? { url: t.url } : {}) }
}

// ---------------------------------------------------------------- a local engine's key (docs/decisions/20261218-panel-local-tab.md)
// Claude Code or Codex in the panel reach the browser through the team's MCP, as an outside AI app: their calls carry no
// run.here. Each of their sends gets a one-time key, made here for the tab that send just noted (notePanelSend). The CLI
// passes it with its browser calls (run.panelKey); a call gets the tab in front only while that window's panel is open,
// the key is live, and its run is the first one that used the key.

/** a key's life: a local answer runs at most 15 minutes (desktop local-engines.ts), a little more here */
export const PANEL_KEY_MS = 16 * 60_000
const KEYS_MAX = 20
interface KeyEntry { chatId: string; at: number; runId: string | null }
const keys = new Map<string, KeyEntry>()
const LOCAL_CHAT = /^local-[0-9a-f]{32}$/

const randomKey = () => {
  const b = new Uint8Array(16)
  crypto.getRandomValues(b)
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
}

/** A local engine's send in `chatId` from the panel of `windowId`: note the tab in front now and make its key, in one
 * step (never a key for a tab noted by an earlier message). Null: not a local chat, no tab found, the panel of that
 * window not open, or a server that does not take keys (`serverTakes`: its hello's panelKeys). */
export async function notePanelKey(chatId: string, windowId: number, serverTakes: boolean, now = Date.now()): Promise<string | null> {
  if (!serverTakes || !LOCAL_CHAT.test(chatId)) return null
  for (const [k, e] of [...keys]) if (e.chatId === chatId) keys.delete(k)
  if ((await notePanelSend(chatId, windowId)) === null) return null
  return mintPanelKey(chatId, now)
}

/** The key for the tab `notePanelKey` has just noted for `chatId` (exported for tests). */
export function mintPanelKey(chatId: string, now = Date.now()): string | null {
  if (!LOCAL_CHAT.test(chatId) || !panelTargetOf(chatId)) return null
  // one live key per chat: the newer send's
  for (const [k, e] of [...keys]) if (e.chatId === chatId || now - e.at > PANEL_KEY_MS) keys.delete(k)
  const key = randomKey()
  keys.set(key, { chatId, at: now, runId: null })
  while (keys.size > KEYS_MAX) keys.delete(keys.keys().next().value!)
  return key
}

/** The answer of that send ended (done, error, Stop, the panel closed): its key does nothing from now on. */
export function endPanelKey(key: string): void { keys.delete(key) }

/** The panel's tab for a call of run `runId` that carries `key`, or null (unknown, ended or expired key, another run
 * than the one that used it first, the panel closed). */
export function panelTargetOfKey(key: string, runId: string, now = Date.now()): { windowId: number; tabId: number; url?: string } | null {
  const e = keys.get(key)
  if (!e) return null
  if (now - e.at > PANEL_KEY_MS) { keys.delete(key); return null }
  if (e.runId !== null && e.runId !== runId) return null
  const t = panelTargetOf(e.chatId)
  if (!t) return null
  e.runId = runId
  return t
}

/** for tests */
export function resetPanelTargets() { panels.clear(); targets.clear(); keys.clear() }
