// connect_browser_profile for Trina's own AI (docs/decisions/20261129-mcp-connect-browser-profile.md): the same as the
// person's MCP apps get (connectors/remote-mcp/browser.ts): the person's open desktop app links a browser profile of
// their computer (chrome/computer.ts) — no click when the extension is there, one "Add to Chrome" when it is not. Only
// in the person's own chat from their own window (never a shared chat, a guest, a scheduled run, Slack, a confidential,
// template or restricted run, nor a sub-agent). The profile links to the asker only: their own app, their own session.
import { PRODUCT } from '@mycel/shared'
import { isGuestUser } from '../credentials/guest-ai'
import { linkSites, linksOf } from '../chrome/store'
import { actionOff, mainOnly } from './shared-actions'
import type { Tool } from './tools'
import type { TurnExec } from './turn'

export const CONNECT_PROFILE_TOOL = 'connect_browser_profile'
/** why the tool is off when the message came from a phone or tablet */
const PHONE = 'a phone or tablet'
const APP = PRODUCT.displayName

const text = (t: string, isError = false) => ({ content: [{ type: 'text' as const, text: t }], ...(isError ? { isError: true } : {}) })

/** Why the tool is not offered in this turn, or null: it is. */
export function connectProfileOff(exec: Pick<TurnExec, 'rt' | 'spec' | 'shared' | 'restricted' | 'templateRun'>): string | null {
  const off = actionOff(exec, null)
  if (off) return off
  if (exec.shared) return 'a shared chat'
  if (isGuestUser(exec.rt.db, exec.spec.userId)) return 'a guest'
  // a phone or tablet (the phone app, or a web window on one) never uses the person's profiles (QA run 3, A-76)
  if (exec.spec.clientKind === 'mobile' || (exec.spec.windowId && exec.rt.hub.isMobileWindow(exec.spec.userId, exec.spec.windowId))) return PHONE
  if (exec.spec.clientKind !== 'web' && exec.spec.clientKind !== 'desktop') return 'not from the app'
  if (!exec.spec.windowId || !exec.rt.hub.isWindowOpen(exec.spec.userId, exec.spec.windowId)) return 'no window'
  // only while the person's desktop app is open somewhere (it does the linking; else Settings › AI browser is the way)
  if (!exec.rt.computers.desktopWindows(exec.spec.userId).length) return 'no desktop app'
  return null
}

/** The person's links as this turn's profiles from now on (turn.ts sets them up at the start); false: this turn has no
 * browser tools, so the next message uses them. */
function addToTurn(exec: TurnExec): boolean {
  if (exec.browserVia === null) return false
  const have = new Set(exec.chromeProfiles.map((p) => p.linkId))
  const add = linksOf(exec.rt.db, exec.spec.userId).filter((l) => !have.has(l.id))
    .map((l) => ({ linkId: l.id, label: l.label, email: l.email, online: true, sites: linkSites(exec.rt.db, l.id), onlyListed: l.only_listed === 1 }))
  // a desktop turn that had no profile runs in the app's own browser: its tools were listed without `profile`, so the
  // new profile is the next message's (switching now would send the AI's next unnamed call there: security review)
  if (exec.browserVia !== 'chrome') return false
  exec.chromeProfiles.push(...add)
  return true
}

export function connectProfileTool(exec: TurnExec): Tool {
  return {
    name: CONNECT_PROFILE_TOOL,
    description: `Connect another of the user's browser profiles (Chrome, Edge, Brave on their computer) so the browser tools can use it, when the task needs an account whose profile is not in the browser profiles list, or none is connected. \`profile\`: the profile's name or account as the user says it; omit to connect every profile not connected yet. The user's ${APP} desktop app opens it and connects it with no click (or the user clicks Add to Chrome once when the extension is missing). It waits up to about 50 seconds and says what happened; tell the user any step it names. The new profile can be used from the next step on.`,
    inputSchema: { type: 'object', properties: { profile: { type: 'string', maxLength: 200, description: 'The profile\'s name, account email or id. Omit: every profile not connected yet.' } }, additionalProperties: false },
    async call(args, files) {
      const off = connectProfileOff(exec)
      if (off === PHONE) return { ...text(`Not available here: this message was sent from a phone or tablet, and the user's browser profiles are only connected and used from their computer. Tell the user that in one sentence; do not say their browser is not connected.`, true), summary: `${CONNECT_PROFILE_TOOL} -> refused: ${off}` }
      if (off) return { ...text(`Not available here (${off}). The user can connect a browser profile in ${APP} › Settings › AI browser.`, true), summary: `${CONNECT_PROFILE_TOOL} -> refused: ${off}` }
      const main = mainOnly(exec, files)
      if (main === 'sub-agent') return { ...text('Not available to a sub-agent.', true), summary: `${CONNECT_PROFILE_TOOL} -> refused: sub-agent` }
      if (main === 'disabled') return { ...text('Access denied: this account is disabled.', true), summary: `${CONNECT_PROFILE_TOOL} -> denied` }
      const a = (args && typeof args === 'object' ? args : {}) as { profile?: unknown }
      const target = typeof a.profile === 'string' ? a.profile.slice(0, 200) : undefined
      const r = await exec.rt.computers.connect({ userId: exec.spec.userId, ...(target ? { target } : {}), via: { kind: 'chat', chatId: exec.spec.chatId }, origin: null, windowId: exec.spec.windowId ?? undefined, signal: exec.abort.signal })
      const usable = r.connected.length ? addToTurn(exec) : true
      if (!usable) r.text += `\nThe browser tools are not part of this answer: the user can ask again in a new message to use the new profile.`
      return { ...text(r.text, !!r.isError), summary: `${CONNECT_PROFILE_TOOL} -> ${r.connected.length ? `connected ${r.connected.length}` : r.isError ? 'not connected' : 'waiting'}` }
    },
  }
}
