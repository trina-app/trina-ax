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
      if (w !== undefined && !panelOpenIn(w)) for (const [chat, t] of [...targets]) if (t.windowId === w) targets.delete(chat)
    })
  })
}

/** A panel is about to send a message in `chatId` about the active tab of its window: remember it (bounded). */
export async function notePanelSend(chatId: string, windowId: number): Promise<number | null> {
  const [tab] = await chrome.tabs.query({ active: true, windowId }).catch(() => [] as chrome.tabs.Tab[])
  if (tab?.id === undefined) return null
  targets.delete(chatId)
  // the page they asked about (the call's page site is this one, not wherever the tab went since)
  targets.set(chatId, { windowId, tabId: tab.id, at: Date.now(), ...(tab.url ? { url: tab.url } : {}) })
  while (targets.size > 50) targets.delete(targets.keys().next().value!)
  return tab.id
}

/** The panel's tab for a call of this chat with run.here, while that window's panel is open; else null. */
export function panelTargetOf(chatId: string): { windowId: number; tabId: number; url?: string } | null {
  const t = targets.get(chatId)
  if (!t || !panelOpenIn(t.windowId)) return null
  return { windowId: t.windowId, tabId: t.tabId, ...(t.url ? { url: t.url } : {}) }
}

/** for tests */
export function resetPanelTargets() { panels.clear(); targets.clear() }
