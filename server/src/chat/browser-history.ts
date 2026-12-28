// search_browser_history for Trina's own AI (docs/decisions/20261129-browser-history-search.md; the search itself:
// chrome/history.ts). The person's own browsing history in their linked browser profiles, so only where nobody else
// reads the answer: the person's own private chat from their own window. Never a scheduled run (nobody watches it), a
// shared or project chat (its answer and its prompts reach other people), a guest, Slack, a confidential, template or
// restricted run, nor a sub-agent. What it finds goes into this one tool answer; the step keeps the words searched, never the pages
// (chat/step-record.ts drops a search tool's result).
import { FILE_STEP_VERB } from '@mycel/shared'
import { isGuestUser } from '../credentials/guest-ai'
import { confidentialChat } from '../safe-ops/confidential'
import { HISTORY_DESCRIPTION, HISTORY_INPUT_SCHEMA, HISTORY_TOOL, runHistorySearch } from '../chrome/history'
import { teamHosts } from '../chrome/team-hosts'
import { allProfilesOn, setAllProfiles, teamAllowsProfileAll } from '../chrome/all-sites'
import { audit } from '../admin/audit'
import { setEverything } from '../chrome/history-yes'
import { tr } from './i18n'
import { mainOnly } from './shared-actions'
import type { Tool } from './tools'
import type { TurnExec } from './turn'

export { HISTORY_TOOL }

/** how long a search waits: with the window that asks open (the person reads it, then Chrome's prompt), and without */
export const HISTORY_WAIT = { ask: 90_000, quiet: 15_000 }

const text = (t: string, isError = false) => ({ content: [{ type: 'text' as const, text: t }], ...(isError ? { isError: true } : {}) })

/** Why the tool is not offered in this turn, or null: it is. */
export function historyOff(exec: Pick<TurnExec, 'rt' | 'spec' | 'shared' | 'restricted' | 'templateRun' | 'chromeProfiles'>): string | null {
  if (exec.shared) return 'a shared chat'
  if (exec.restricted || exec.templateRun) return 'restricted'
  if (exec.spec.clientKind === 'slack') return 'slack'
  // never a scheduled run: nobody watches it, and a page or web result it read could ask it to search and send on
  // (security review)
  if (exec.spec.clientKind === 'schedule') return 'schedule'
  if (exec.spec.clientKind !== 'web' && exec.spec.clientKind !== 'desktop') return 'not from the app'
  if (isGuestUser(exec.rt.db, exec.spec.userId)) return 'a guest'
  if (confidentialChat(exec.rt.db, exec.spec.chatId)) return 'confidential'
  // only the person's own linked profiles (turn.ts sets them up; never another member's)
  if (!exec.chromeProfiles.some((p) => !p.app)) return 'no browser profile'
  return null
}

export function historyTool(exec: TurnExec): Tool {
  return {
    name: HISTORY_TOOL,
    description: HISTORY_DESCRIPTION,
    inputSchema: HISTORY_INPUT_SCHEMA,
    label(args, locale) {
      const q = typeof (args as { query?: unknown } | null)?.query === 'string' ? (args as { query: string }).query.replace(/\s+/g, ' ').trim().slice(0, 80) : ''
      const verb = FILE_STEP_VERB[HISTORY_TOOL]![locale] ?? FILE_STEP_VERB[HISTORY_TOOL]!.en
      return q ? `${verb} · ${exec.redact(q)}` : verb
    },
    async call(args, files) {
      const off = historyOff(exec)
      if (off) return { ...text(`Not available here (${off}). The user's browsing history is searched only in their own private chat.`, true), summary: `${HISTORY_TOOL} -> refused: ${off}` }
      const main = mainOnly(exec, files)
      if (main === 'sub-agent') return { ...text('Not available to a sub-agent.', true), summary: `${HISTORY_TOOL} -> refused: sub-agent` }
      if (main === 'disabled') return { ...text('Access denied: this account is disabled.', true), summary: `${HISTORY_TOOL} -> denied` }
      const { rt, spec } = exec
      let before: string | null = null
      const r = await runHistorySearch({
        db: rt.db, chrome: rt.chrome, userId: spec.userId, profiles: exec.chromeProfiles, tz: exec.shownZone, now: Date.now(),
        teamHosts: teamHosts(rt.ctx), ask: true, timeoutMs: HISTORY_WAIT, signal: exec.abort.signal,
        denied: exec.historyDenied,
        // one yes of the person covers all their profiles (docs/decisions/20261215-history-one-ask-all-profiles.md)
        everyProfile: true,
        // at most one window per answer, across all its calls
        window: exec.historyWindow,
        // the same window asks for every site too, when the team lets people allow that and nothing gave it yet: one
        // question for sites and history (docs/decisions/20261217-chrome-ext-one-prompt.md)
        sites: { offer: teamAllowsProfileAll(rt.db) && !allProfilesOn(rt.db, spec.userId), give: () => allowSitesFromHistoryWindow(exec) },
        // a closed profile it needs opens by itself, as for a browser call (chat/tools.ts)
        wake: async (id) => {
          const w = await rt.computers.wake(spec.userId, id, () => rt.chrome.online(id), { via: { kind: 'chat', chatId: spec.chatId }, signal: exec.abort.signal })
          if (w === 'online') for (const p of exec.chromeProfiles) if (p.linkId === id) { p.online = true; delete p.opens }
          return w
        },
        // the step says where to look while the window that asks is open
        asking: (profile) => exec.patchToolStep(HISTORY_TOOL, (st) => { before ??= st.label; return { label: `${before} · ${tr('historyAsking', spec.locale, { profile: exec.redact(profile) })}`.slice(0, 500) } }),
      }, args)
      // the person answered: the step says what it searched again
      if (before !== null) { const label: string = before; exec.patchToolStep(HISTORY_TOOL, () => ({ label })) }
      for (const h of r.hits) exec.historyPages.add(h.url)
      return { ...text(r.text, r.isError), summary: r.summary }
    },
  }
}

/** The person said Always allow on the history window that also named every site: all sites in all profiles, as on the
 * chat's card (chrome/history.ts `sites`), for the rest of this answer too. Audited. */
function allowSitesFromHistoryWindow(exec: TurnExec) {
  const { rt, spec } = exec
  // together or not at all (review of #1531)
  rt.db.transaction(() => {
    if (setAllProfiles(rt.db, spec.userId, true, 'history')) audit(rt.db, { actor: spec.userId, action: 'ai.always_allow', target: spec.userId, detail: { kind: 'chrome_all_profiles', on: true, via: 'history', turnId: spec.turnId } })
    // the window named Trina's AI and the AI apps connected to <app>: the record that covers those apps too
    if (setEverything(rt.db, spec.userId, true, 'history')) audit(rt.db, { actor: spec.userId, action: 'ai.always_allow', target: spec.userId, detail: { kind: 'chrome_everything', on: true, via: 'history', turnId: spec.turnId } })
  })()
  for (const p of exec.chromeProfiles) if (!p.app && !p.onlyListed) p.allSites = true
}
