// The worker's side of the first install's one tab (welcome.ts): open it once when the desktop app did not link the
// install, and show "Connected" in that same tab when the app links it later (never two tabs).
import { probeNative } from './app-hello'
import { probeHelper } from './local'
import { loadLink } from './state'
import { shouldWelcome, WELCOME_KEY, WELCOME_TAB_KEY, welcomePath, welcomePick } from './welcome'

/** "Connected to <team>" where the person is: in the welcome tab when it is still open, else a new tab */
export async function showLinkedTab(): Promise<void> {
  // the welcome tab being opened right now: wait for it, then take it (never a second tab beside it)
  await opening
  const url = chrome.runtime.getURL('pair.html#linked')
  const open = (await chrome.storage.session.get(WELCOME_TAB_KEY).catch(() => ({} as Record<string, unknown>)))[WELCOME_TAB_KEY]
  if (typeof open === 'number') {
    await chrome.storage.session.remove(WELCOME_TAB_KEY).catch(() => {})
    // (closed by the person meanwhile: a new tab)
    if (await chrome.tabs.update(open, { url, active: true }).then(() => true, () => false)) return
  }
  await chrome.tabs.create({ url, active: true }).catch(() => {})
}

/** The first install's one tab: the choice, with the big button for what is on this computer. Once ever: the mark is
 * written before Chrome is asked anything (the alarm may link meanwhile: then "Connected" only, in this tab). */
let opening: Promise<void> | null = null
export function openWelcome(reason: string | undefined): Promise<void> {
  if (opening) return opening
  opening = open(reason).finally(() => { opening = null })
  return opening
}

async function open(reason: string | undefined): Promise<void> {
  try {
    const shown = Boolean((await chrome.storage.local.get(WELCOME_KEY))[WELCOME_KEY])
    if (!shouldWelcome({ reason, shown, linked: Boolean(await loadLink()) })) return
    await chrome.storage.local.set({ [WELCOME_KEY]: { at: Date.now() } })
    const [app, local] = await Promise.all([probeNative(), probeHelper()])
    // linked while Chrome looked (the app answered late): its "Connected" tab only
    if (await loadLink()) return
    const tab = await chrome.tabs.create({ url: chrome.runtime.getURL(welcomePath(welcomePick(app, local))), active: true })
    if (tab?.id !== undefined) await chrome.storage.session.set({ [WELCOME_TAB_KEY]: tab.id })
  } catch {
    // no tab: the toolbar icon has the same choice
  }
}
