// The desktop terminal tools for <app>'s own AI (docs/decisions/20261130-desktop-terminal-ai.md and
// 20261201-terminal-shared-heavy-jobs.md; inputs: shared/src/terminal-tools.ts). They ride on the browser.call channel
// to the desktop window that sent the turn; the desktop app runs them on its terminal dock's tabs of this chat, and asks
// the person in its own bar before every terminal_run its rules do not cover. The terminal is the person's own computer,
// so only ever the sender's own: the person's private chat, a room's side chat, and (from an app of
// TERMINAL_BRIDGE_VERSION_SHARED) shared and project-shared chats, behind the person's one notice there, as their own
// connections. Never Slack, a scheduled run or a turn the server's recovery started, a guest, a confidential, template
// or restricted run, nor a sub-agent.
import { SHELL_KIND_WORDS, shellDescription, shellKind, TERMINAL_BRIDGE_VERSION, TERMINAL_BRIDGE_VERSION_SHARED, TERMINAL_TOOLS, terminalToolJsonSchema } from '@mycel/shared'
import type { AppBrowserResult as BrowserResult, TerminalOutcome, TerminalToolName } from '@mycel/shared/api'
import { audit } from '../admin/audit'
import { isGuestUser } from '../credentials/guest-ai'
import { confidentialChat } from '../safe-ops/confidential'
import { teamAllowsAlways } from './always-allow'
import { tr } from './i18n'
import { Audiences, labelName } from './shared'
import { mainOnly } from './shared-actions'
import { planTerminalFiles, saveTerminalOut } from './terminal-files'
import { uploadSummary } from './browser-upload'
import type { Tool } from './tools'
import type { TurnExec } from './turn'
import { countAutoPass, takeAsked } from './terminal-auto'
import { relayTimeoutError } from '../realtime/browser-relay'

export const TERMINAL_TOOL_NAMES: readonly TerminalToolName[] = ['terminal_read', 'terminal_run', 'terminal_stop', 'terminal_files']

const text = (t: string, isError = false) => ({ content: [{ type: 'text' as const, text: t }], ...(isError ? { isError: true } : {}) })

type Exec = Pick<TurnExec, 'rt' | 'spec' | 'shared' | 'restricted' | 'templateRun' | 'appWindow' | 'fromSlack'>

/** Auto mode's part of a terminal audit row (docs/decisions/20261206-terminal-auto-mode.md): what let the run go
 * (`rule`, `read-only`, Trina's hook, the review, the person's click), the hook's and the review's time, and for a run
 * the review refused its category (`reason`). Never output. */
export interface TerminalAutoAudit { by: 'rule' | 'read-only' | 'hook' | 'classifier' | 'person'; hookMs?: number; classifierMs?: number }

/** Why the terminal tools (or `tool` of them) are not offered in this turn, or null: they are. */
export function terminalOff(exec: Exec, tool?: TerminalToolName): string | null {
  if (exec.restricted || exec.templateRun) return 'restricted'
  // (a scheduled run's clientKind is 'schedule')
  if (exec.spec.clientKind !== 'desktop') return 'not from the desktop app'
  // a turn the server's start-up recovery started: nobody is known to be at that window (counts as scheduled)
  if (exec.spec.recovered) return 'resumed after a restart'
  if (exec.fromSlack) return 'slack'
  const { db } = exec.rt
  if (isGuestUser(db, exec.spec.userId)) return 'a guest'
  if (confidentialChat(db, exec.spec.chatId)) return 'confidential'
  // the window's desktop app has the terminal (not a store build, not an older app); a shared chat, and terminal_files,
  // need the app that shows the shared chat on its bar and copies files
  const need = exec.shared || tool === 'terminal_files' ? TERMINAL_BRIDGE_VERSION_SHARED : TERMINAL_BRIDGE_VERSION
  if (!exec.appWindow || exec.rt.relay.paneVersion(exec.spec.userId, exec.appWindow) < need) return 'no terminal in this app'
  return null
}

/** The audit log's row for one AI terminal action (admins see it on the activity log; Admin › Audit): who, which chat,
 * the tool, the line asked (terminal_run, the person's stored keys hidden), the tab, what happened and when. Never the
 * tab's output, never a file's bytes (terminal_files: how many files and their names). `result`: the desktop's outcome,
 * or `server_rule` when the server refused before sending. */
export const TERMINAL_AUDIT_ACTION = 'ai.terminal'
export function auditTerminal(exec: Pick<TurnExec, 'rt' | 'spec' | 'redact'>, e: { tool: TerminalToolName; args: Record<string, unknown>; result: TerminalOutcome | 'server_rule' | 'blocked'; tab?: string; reason?: string; tabBy?: 'person' | 'ai'; rule?: string; files?: { dir: 'in' | 'out'; names: string[]; saved?: number; from?: string }; auto?: TerminalAutoAudit }) {
  const command = e.tool === 'terminal_run' && typeof e.args.command === 'string' ? exec.redact(e.args.command.slice(0, 4000)) : undefined
  const asked = typeof e.args.tab === 'string' || typeof e.args.tab === 'number' ? String(e.args.tab).slice(0, 40) : undefined
  const tab = e.tab ?? asked
  const files = e.files ? { dir: e.files.dir, count: e.files.names.length, names: e.files.names.slice(0, 20).map((n) => exec.redact(n.slice(-200))), ...(e.files.saved !== undefined ? { saved: e.files.saved } : {}), ...(e.files.from ? { from: exec.redact(e.files.from) } : {}) } : undefined
  try {
    audit(exec.rt.db, {
      actor: exec.spec.userId,
      action: TERMINAL_AUDIT_ACTION,
      target: exec.spec.chatId,
      detail: { tool: e.tool, chatId: exec.spec.chatId, turnId: exec.spec.turnId, result: e.result, ...(command !== undefined ? { command } : {}), ...(tab ? { tab } : {}), ...(e.tabBy ? { tabBy: e.tabBy } : {}), ...(e.rule ? { rule: exec.redact(e.rule.slice(0, 1000)) } : {}), ...(e.reason ? { reason: e.reason } : {}), ...(files ? { files } : {}), ...(e.auto ? { by: e.auto.by, ...(e.auto.hookMs !== undefined ? { hookMs: e.auto.hookMs } : {}), ...(e.auto.classifierMs !== undefined ? { classifierMs: e.auto.classifierMs } : {}) } : {}) },
    })
  } catch {
    /* the audit write must not break the answer (a read-only database during a backup) */
  }
}

/** A rule the person added ("Always allow" on the desktop pane's bar) or removed on their computer: one row
 * (`ai.terminal.rule_added`, `ai.terminal.rule_removed`) with the pattern and the folder (shortened), never output. */
export function auditRule(exec: Pick<TurnExec, 'rt' | 'spec' | 'redact'>, what: 'rule_added' | 'rule_removed', r: { pattern: string; folder: string }) {
  try {
    audit(exec.rt.db, { actor: exec.spec.userId, action: `${TERMINAL_AUDIT_ACTION}.${what}`, target: exec.spec.chatId, detail: { rule: exec.redact(r.pattern.slice(0, 1000)), folder: r.folder.slice(0, 300), chatId: exec.spec.chatId, turnId: exec.spec.turnId } })
  } catch {
    /* the audit write must not break the answer */
  }
}

const LABEL = { terminal_read: 'terminalRead', terminal_run: 'terminalRun', terminal_stop: 'terminalStop', terminal_files: 'terminalFiles' } as const
/** a shared chat's step, as everyone in it sees it: whose computer, while it runs and once it is done */
const SHARED_LABEL = {
  terminal_read: ['terminalReadingOn', 'terminalReadOn'],
  terminal_run: ['terminalRunningOn', 'terminalRanOn'],
  terminal_stop: ['terminalStoppingOn', 'terminalStoppedOn'],
  terminal_files: ['terminalCopyingOn', 'terminalCopiedOn'],
} as const

/** The names a terminal_files call gives, for the audit row and the step (only the last part of each path) */
const fileNames = (args: Record<string, unknown>): { dir: 'in' | 'out'; names: string[] } | undefined => {
  const dir = Array.isArray(args.in) ? 'in' : Array.isArray(args.out) ? 'out' : null
  if (!dir) return undefined
  const list = (args[dir] as unknown[]).filter((x): x is string => typeof x === 'string')
  return { dir, names: list.map((p) => p.split('/').filter(Boolean).pop() ?? p) }
}

/** The chat's title for the desktop's bar in a shared chat (secrets hidden, one line, at most 120 characters) */
function chatTitle(exec: TurnExec): string {
  let t = ''
  try { t = (exec.rt.db.query('SELECT title FROM chats WHERE id = ?').get(exec.spec.chatId) as { title: string | null } | null)?.title ?? '' } catch { t = '' }
  return [...exec.redact(t.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim() || 'Chat')].slice(0, 120).join('')
}

/** A shared chat that someone else sees now: only then does the desktop's card say "asked in the shared chat '…'". A
 * project chat only its asker sees (a project of one: the chat says "Only you can see this chat") is not called shared
 * there (final QA 12-07, Windows N4). Unknown: shared (the safe side). */
function othersSee(exec: TurnExec): boolean {
  if (!exec.shared) return false
  try {
    const row = exec.rt.store.chatRow(exec.spec.chatId)
    return !row || new Audiences(exec.rt.db, exec.rt.files).ofChat(row).length > 1
  } catch {
    return true
  }
}

export function terminalTool(exec: TurnExec, name: TerminalToolName): Tool {
  /** the step's words: in a shared chat "Running on Dion's computer · npm run build" ("Ran on ..." when done). A run
   * (docs/AGENTS/plan/20261206-0939-terminal-pane-run-ui.md) is "<plain words> · <command>", as box_shell's step: the
   * AI's description (shellDescription), else the words for the command's kind; a shared chat's "Running on Dion's
   * computer: <words>"; the folder sync's counts after " — ". The web app shows the words and the command in the opened
   * step (localizeStep); an older one shows the whole line. */
  const stepLabel = (args: unknown, locale: Parameters<typeof tr>[1], done: boolean, extra?: string | null): string => {
    const a = (args ?? {}) as { command?: unknown; description?: unknown; tab?: unknown; in?: unknown; out?: unknown }
    const files = name === 'terminal_files' ? fileNames(a as Record<string, unknown>) : undefined
    // terminal_files names no team path in its step (someone here may not see it): how many files, which way
    const what = name === 'terminal_run' && typeof a.command === 'string' ? a.command : files ? `${files.dir === 'in' ? '→' : '←'} ${files.names.length}` : typeof a.tab === 'string' || typeof a.tab === 'number' ? String(a.tab) : ''
    const shown = exec.redact(what.replace(/\s+/g, ' ').trim().slice(0, 120))
    // " · " parts the words from the command (localizeStep cuts at the first one): never inside the words or the sync's
    // counts ("팀 변경 0개 받음 · 0개 올림" read as part of the command, final QA 12-07 FAIL-1)
    const plain = (x: string) => x.replace(/ · /g, ', ')
    const sharedVerb = exec.shared ? tr(SHARED_LABEL[name][done ? 1 : 0], locale, { name: labelName(exec.rt.store, exec.spec.userId) }) : null
    if (name === 'terminal_run') {
      const kind = SHELL_KIND_WORDS[shellKind(typeof a.command === 'string' ? a.command : '')]
      const words = plain(exec.redact(shellDescription(a.description)) || (kind[locale] ?? kind.en))
      const head = `${sharedVerb ? `${sharedVerb}: ${words}` : words}${extra ? ` — ${plain(extra)}` : ''}`
      return shown ? `${head} · ${shown}` : head
    }
    const verb = sharedVerb ?? tr(LABEL[name], locale)
    const line = shown ? `${verb} · ${shown}` : verb
    return extra ? `${line} · ${extra}` : line
  }
  return {
    name,
    description: TERMINAL_TOOLS[name].description,
    inputSchema: terminalToolJsonSchema(name),
    label(args, locale) { return stepLabel(args, locale, false) },
    async call(rawArgs, files) {
      const args = (rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs) ? rawArgs : {}) as Record<string, unknown>
      const named = name === 'terminal_files' ? fileNames(args) : undefined
      const main = mainOnly(exec, files)
      const off = terminalOff(exec, name) ?? (main === 'sub-agent' ? 'sub-agent' : main === 'disabled' ? 'disabled account' : null)
      if (off) {
        auditTerminal(exec, { tool: name, args, result: 'server_rule', reason: off, ...(named ? { files: named } : {}) })
        if (main === 'disabled') return { ...text('Access denied: this account is disabled.', true), summary: `${name} -> denied` }
        if (main === 'sub-agent') return { ...text('Not available to a sub-agent.', true), summary: `${name} -> refused: sub-agent` }
        return { ...text(`Not available here (${off}). The terminal tools work only in a chat the user sends from the desktop app on their computer, and not in a scheduled run.`, true), summary: `${name} -> refused: ${off}` }
      }
      // a shared chat: the sender's one notice for their terminal first (once per person; nothing reaches the computer
      // before it), and what the tools bring in joins the answer's read record as theirs (chat/turn.ts
      // confirmSharedTerminal). terminal_files out brings nothing into the answer (the bytes go to a file)
      if (exec.shared) {
        const no = await exec.confirmSharedTerminal(name === 'terminal_files' && named?.dir === 'out' ? { record: false } : {})
        if (no) {
          auditTerminal(exec, { tool: name, args, result: 'server_rule', reason: 'notice declined', ...(named ? { files: named } : {}) })
          return { ...text(no, true), summary: `${name} -> not run (shared chat: terminal notice)` }
        }
      }
      const { rt, spec } = exec
      // the team's "Always allow" switch off: the desktop app offers no Always and no rule of the person's holds
      const alwaysOff = !teamAllowsAlways(rt.db)
      // terminal_files: its files checked as the person before anything goes (chat/terminal-files.ts)
      const plan = name === 'terminal_files' ? await planTerminalFiles(exec, args) : null
      if (plan && 'refused' in plan) {
        auditTerminal(exec, { tool: name, args, result: 'server_rule', reason: plan.summary.replace(/^terminal_files -> /, '').slice(0, 200), ...(named ? { files: named } : {}) })
        return { ...text(plan.refused, true), summary: plan.summary }
      }
      const win = exec.appWindow!
      // Auto (chat/terminal-auto.ts): a run that reached here in an Auto attempt was let through by Trina's hook or by the
      // review; the app runs it with no click only in its own Auto mode and below its floors. Not after the pause in
      // this answer (the app asks again), never for a sub-agent (refused above)
      const autoState = name === 'terminal_run' && exec.autoAttempt ? exec.terminalAuto : null
      const command = typeof args.command === 'string' ? args.command : ''
      const hook = autoState ? autoState.hook.get(command) : undefined
      if (autoState && hook) autoState.hook.delete(command)
      const asked = autoState ? takeAsked(autoState, command) : undefined
      const classifierMs = hook ? undefined : asked
      if (autoState) countAutoPass(autoState)
      // only the review's own verdict goes to the app: a hook's allow came through the page (the app's own rules cover
      // what it allows), and a run the person approved on the prompt card is the app's own approval (security review of
      // #1179, blocking 1 and item 4)
      const prompted = autoState ? autoState.prompted.delete(command) : false
      // and only for a line the hook passed on to the review: anything else (no hook answer, another line) has no verdict
      const passedOn = autoState ? autoState.passed.delete(command) : false
      const verdict = autoState && !autoState.paused && !hook && !prompted && passedOn ? { verdict: 'allowed' as const, by: 'classifier' as const } : undefined
      let callId: string | null = null
      const prepare = plan ? (id: string, deadline: number) => { callId = id; return plan.prepare(id, deadline, win) } : undefined
      let r: BrowserResult
      try {
        r = await rt.relay.call({ userId: spec.userId, windowId: win, turnId: spec.turnId, chatId: spec.chatId, tool: name, args, signal: exec.abort.signal, terminal: { user: spec.userId, ...(alwaysOff ? { alwaysOff: true as const } : {}), ...(verdict ? { auto: verdict } : {}) }, ...(othersSee(exec) ? { shared: { chat: chatTitle(exec), ...(exec.solo ? { solo: true as const } : {}) } } : {}), ...(prepare ? { prepare } : {}) })
      } catch (e) {
        if (plan?.dir === 'out') await saveTerminalOut(exec, callId, plan.folder(), { callId: '', ok: false, content: [] }).catch(() => {})
        throw e
      }
      // out: what came from the computer saved where this chat saves files (every check of a save there)
      const out = plan?.dir === 'out' ? await saveTerminalOut(exec, callId, plan.folder(), r) : null
      // in: where each file came from, its size and hash, as file_upload's audit line (never its content)
      const from = plan?.dir === 'in' ? uploadSummary(plan.files) : undefined
      // Auto's part of the row: what let it go, as the app tells it (a rule, the read-only set, the verdict, a click)
      const by = r.terminal?.by
      const autoAudit: TerminalAutoAudit | undefined = autoState ? { by: by === 'verdict' ? (hook ? 'hook' : 'classifier') : by === 'rule' || by === 'read-only' ? by : 'person', ...(hook ? { hookMs: hook.ms } : {}), ...(classifierMs !== undefined ? { classifierMs } : {}) } : undefined
      auditTerminal(exec, { tool: name, args, result: r.terminal?.outcome ?? 'error', tab: r.terminal?.tab, tabBy: r.terminal?.tabBy, rule: r.terminal?.rule, ...(named ? { files: { ...named, ...(out ? { saved: out.saved.length } : {}), ...(from ? { from } : {}) } } : {}), ...(autoAudit ? { auto: autoAudit } : {}) })
      // the rules the person added with this answer's Always allow, and the ones they removed on that computer since
      // their last result: one row each in the team's audit log
      for (const x of r.terminal?.added ?? []) auditRule(exec, 'rule_added', x)
      for (const x of r.terminal?.removed ?? []) auditRule(exec, 'rule_removed', x)
      // the step everyone in a shared chat sees says it ran (its output never goes on the step: no detail); the folder
      // sync before a run adds its counts ("Got 3 changes from the team · sent 5"), and files someone else changed too
      // ("Dion and a teammate both changed index.html. Trina combines them.": the files' last names only)
      const sync = r.terminal?.sync
      const combineFiles = (sync?.combine ?? []).map((p) => exec.redact(p.split('/').pop() ?? p).slice(0, 80)).slice(0, 3)
      const combine = combineFiles.length ? tr('terminalSyncCombine', spec.locale, { name: labelName(exec.rt.store, spec.userId), files: combineFiles.join(', ') + ((sync?.combine?.length ?? 0) > 3 ? ', …' : '') }) : null
      // nothing came or went: no counts on the step ("팀 변경 0개 받음 · 0개 올림" was sync jargon on a plain step, Mac QA 12-06)
      const moved = !!sync && (sync.got > 0 || sync.sent > 0)
      const synced = sync ? (combine ?? (sync.offline ? tr('terminalNotSynced', spec.locale, { name: labelName(exec.rt.store, spec.userId) }) : moved ? tr('terminalSynced', spec.locale, { got: String(sync.got), sent: String(sync.sent) }) : null)) : null
      // the call's own wait ran out while the person's app window is still connected: the card waited for an answer
      // that never came (re-check of #1184, item 10: the app's "no answer" is due before this, so it got lost on the
      // way). Said as no answer, never as the app closed; the app drops the call (call-relay.ts timeout cancel)
      const waitedOut = !r.ok && !r.terminal && (name === 'terminal_run' || name === 'terminal_files') && r.error === relayTimeoutError(name) && rt.relay.windowAlive(spec.userId, win)
      const unanswered = r.terminal?.outcome === 'timeout' || waitedOut
      // the app stopped answering before it said how the run went (closed, asleep, offline): the step says so plainly
      const gone = !r.ok && !r.terminal && name === 'terminal_run' && !waitedOut
      // ONE patch per call (patchToolStep patches a step once; a second one would land on the next run's step): the
      // words, and for a run the relay's id of the call, so the step finds its output in the app (Step.runCall)
      const label = gone ? stepLabel(args, spec.locale, false, tr('terminalAppClosed', spec.locale))
        // a run nobody answered: "답이 없어서 실행하지 않았어요" (after the sync's counts, when there are some)
        : name === 'terminal_run' && unanswered ? stepLabel(args, spec.locale, false, synced ? `${synced}, ${tr('terminalUnanswered', spec.locale)}` : tr('terminalUnanswered', spec.locale))
        // Auto mode: a run on the verdict says so on its step ("자동으로 실행")
        : name === 'terminal_run' && r.terminal?.by === 'verdict' ? `${tr('terminalRanAuto', spec.locale)} · ${exec.redact(String(args.command ?? '').replace(/\s+/g, ' ').trim().slice(0, 120))}`
          : exec.shared || synced ? stepLabel(args, spec.locale, !!exec.shared, synced) : undefined
      const runCall = name === 'terminal_run' && r.callId ? r.callId : undefined
      // a card nobody answered in time, or the person's no: said beside the step ("답 없음", "거절됨"), never a spinner
      // (final QA 12-07 F5b)
      const said = unanswered ? 'unanswered' as const : r.terminal?.outcome === 'declined' ? 'declined' as const : null
      if (label !== undefined || runCall || said) exec.patchToolStep(name, () => ({ ...(label !== undefined ? { label } : {}), ...(runCall ? { runCall } : {}), ...(said ? { outcome: { end: said } } : {}) }))
      if (waitedOut) {
        return { content: [{ type: 'text' as const, text: name === 'terminal_run' ? 'The user did not answer within 3 minutes, so nothing was typed. Ask the user whether to run it.' : 'The user did not answer within 3 minutes, so nothing was copied.' }], isError: true, summary: `${name} -> unanswered` }
      }
      if (gone) {
        return { content: [{ type: 'text' as const, text: `The desktop app stopped answering before the run finished (it was closed, asleep or offline), so it may not have run. Tell the user in plain words and ask them to open the app and try again. (${(r.error ?? '').slice(0, 200)})` }], isError: true, summary: `${name} -> error: app gone` }
      }
      const content = out ? [{ type: 'text' as const, text: out.text }] : r.content.filter((c) => c.type === 'text').map((c) => ({ type: 'text' as const, text: (c as { text: string }).text }))
      const ok = out ? r.ok || out.saved.length > 0 : r.ok
      // Auto mode: a refused line the person ran themselves from the app's block card since the last result
      if (name === 'terminal_run' && exec.terminalAuto?.notes.length) content.push(...exec.terminalAuto.notes.splice(0).map((t) => ({ type: 'text' as const, text: t })))
      if (!r.ok) content.push({ type: 'text', text: `Error: ${r.error ?? 'terminal tool failed'}` })
      if (!content.length) content.push({ type: 'text', text: r.ok ? 'OK' : 'Error' })
      return { content, isError: !ok, summary: `${name} -> ${r.ok ? 'ok' : 'error: ' + (r.error ?? '').slice(0, 200)}${out ? ` (${out.saved.length} saved)` : ''}` }
    },
  }
}
