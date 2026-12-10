// connect_service with `pasted` (docs/decisions/20261206-paste-connect.md; plan docs/AGENTS/plan/
// 20261206-0834-paste-mcp-command-connect.md PR-5): the person pastes a command, a config or an install line and says
// "add this"; the AI passes what they pasted and the person finishes it on ONE card. The card shows the exact command
// (each secret as ••••), where it runs (this computer / the team server), who uses it ("Everyone" only for an owner or
// admin, read again on Connect) and each secret as its own field. Nothing runs before Connect, never through a shell.
//
// Secret values come only from the person's own paste of this same program in their recent messages in this chat
// (typed-secrets.ts ownRecentMessages, the twin by samePasted), for the same field: a value the AI put in is never used
// (it may be one the person typed for something else), and a program with no twin (the caution line) fills nothing. The server keeps found values
// for this card only (never in the card itself, a step or a log); the person may type another one on the card, sealed
// in the browser for 'integration.secret'. A program on the computer gets its values on that computer only, in the
// desktop app's own confirm (11-18 rule 4): the card sends none for it.
//
// The caution line: an item with no exact twin (shared/src/connect/paste.ts samePasted: same type, command, arguments,
// setting names) among the items parsed by the same parser from the person's own recent messages. Never a substring
// check: one changed argument or one extra setting name shows it.
//
// Adding a program is never covered by Always allow (D4): the card is the person's explicit yes, as typing
// `claude mcp add` is. Its tools then follow the ordinary rules.
//
// Install lines (D8, plan PR-7): `npm i -g x`, `pip install x`, `pipx install x` and `uv tool install x` show on the same
// card as rows of their own, "Just me" only: after Connect the tool installs them into the person's own dev environment
// on the team server (npm's prefix and uv's tools in the run's home, srt/config.ts personalPrefix), through the turn's
// box_shell host with every check a command has. The programs land last on PATH (personalBin), so none can stand in for
// git's wrapper, node or Python, and they work in the next command. pip --user stays off (the box's Python is a venv
// with the user site off): pip and pipx lines install with `uv tool install`, each package in a venv of its own.
// brew and apt are refused with the reason (system programs come from scripts/system/packages.json); team-wide installs
// are not offered.
import { localCommandKey, runsOnOf, type Integration, type Locale, type ProgramPlace, type TurnConnectBody, type TurnConnectResult, type TurnRequest } from '@mycel/shared/api'
import { parsePasted, pastedInText, samePasted, type PastedItem, type PasteStyle } from '@mycel/shared/connect/paste'
import { programComputerOnly, programFields, programLine, programSpec } from '@mycel/shared/connect/program'
import { uuidv7 } from '@mycel/shared'
import type { AppContext } from '../context'
import type { McpContent } from '../turns'
import { fail, HttpError } from '../http/errors'
import { getTeamSettings } from '../admin/settings'
import { unsealOrFail } from '../credentials/service'
import { credentialsOf } from '../credentials/store'
import { hiddenText, integrationsOf, oneLine } from '../integrations/connections/service'
import { getRow, isAdmin, mayUse, selectRows, savedTools, disabledTools, type Row, type Viewer } from '../integrations/connections/store'
import { localOn, localSpecOf, onServer } from '../integrations/connections/local'
import { codeOnly } from '../integrations/connections/refusal'
import { say } from '../integrations/connections/text'
import { refusal, SCREEN } from '../policy/refusal'
import { mayManageNow } from '../auth/manage-context'
import { STEP_UP_REASON, STEP_UP_TOOL_TEXT } from './step-up'
import { ownRecentMessages } from './typed-secrets'
import { tr } from './i18n'
import type { TurnExec } from './turn'
import { boxShellTool } from '../devenv/tool'
import { devEnvFlag, documentsOnlyServer, mayUseDevEnv, teamInForce, teamSetting } from '../devenv/setting'
import { confidentialChat } from '../safe-ops/confidential'
import { appLabel } from './app-map'

type ToolOut = { content: McpContent[]; isError?: boolean; summary: string }
type Card = Extract<TurnRequest, { kind: 'connect_service' }>
type Stdio = Extract<PastedItem, { type: 'stdio' }>
type Cli = Extract<PastedItem, { type: 'cli' }>

const TOOL = 'connect_service'
/** the longest value one field takes (as service.ts MAX_PROGRAM_VALUE) */
const VALUE_MAX = 64 * 1024
/** tool names the result lists per program at most */
const TOOLS_LISTED = 30

/** What a paste card keeps on the server while it is open: the programs as parsed, the values found in the person's
 * own messages (never sent anywhere), and the connections Connect made. */
interface Kept {
  items: Stdio[]
  /** the card's install lines, after its programs (card item `items.length + n` is install line n) */
  installs: Cli[]
  /** the install lines Connect picked (indexes in `installs`): the tool runs them after the card */
  installing: number[]
  found: Record<string, string>[]
  places: ProgramPlace[]
  everyone: boolean
  /** connections this card made, in item order */
  made: string[]
  /** programs Connect started that never answered MCP (service.ts createProgram removed them): not connectors */
  notConnectors: string[]
  /** set once Connect ran (a second Connect is refused) */
  done: boolean
}
const kept = new WeakMap<TurnExec, Map<string, Kept>>()
const keptOf = (exec: TurnExec) => { let m = kept.get(exec); if (!m) kept.set(exec, (m = new Map())); return m }

/** Programs that only run on a computer: srt has no Docker (D5). */
const computerOnly = programComputerOnly
/** The stored spec of a pasted program (shared/src/connect/program.ts, as Settings' paste box makes it). */
export const specOf = programSpec

const shq = (w: string) => `'${w.replace(/'/g, `'\\''`)}'`

/** The command an install line runs in the person's dev environment, as the card shows it: npm into its global prefix
 * (the run's npm_config_prefix, srt/config.ts personalPrefix), pip, pipx and uv with `uv tool install`, one package a
 * time (uv takes one; the user site of pip --user is off in a run). Only the package names of the paste, quoted, never
 * its options (an option could name another registry or a file). null: brew, which never installs here. */
export function installLine(i: Cli): string | null {
  if (i.manager === 'npm') return `npm install -g --no-fund --no-audit ${i.packages.map(shq).join(' ')}`
  if (i.manager === 'brew') return null
  return i.packages.map((p) => `uv tool install ${shq(p)}`).join(' && ')
}

/** The marker the install's command prints before the programs it added (one name a line) */
const ADDED = '@@trina-installed@@'
/** box_shell's command for an install line: the line, with all its output on stderr (so stdout holds only what this
 * command prints), then its exit code and the names that are new in the run's personal bin (srt/config.ts
 * personalBin: $HOME/.local/bin), in a fixed order */
export const installCommand = (line: string) =>
  `mkdir -p "$HOME/.local/bin" && LC_ALL=C ls -1 "$HOME/.local/bin" > "$TMPDIR/.trina-bin-before" && { ${line}; } 1>&2; s=$?; echo "${ADDED} $s"; LC_ALL=C ls -1 "$HOME/.local/bin" | LC_ALL=C comm -13 "$TMPDIR/.trina-bin-before" -; rm -f "$TMPDIR/.trina-bin-before"; exit $s`

/** What an install's box_shell answer says: its exit code and the programs it added (names only). Read from the LAST
 * marker in the stdout section (devenv/tool.ts answer: from "--- stdout ---" up to "--- stderr ---"): a package's install
 * script prints only to stderr (installCommand), so a marker it fakes never stands in for the real one, which is the
 * last thing this command prints on stdout. */
export function installOutcome(text: string): { code: number | null; programs: string[] } {
  const lines = text.split('\n')
  // no stdout section (stopped before the marker printed, or nothing printed): no outcome
  const from = lines.indexOf('--- stdout ---')
  if (from === -1) return { code: null, programs: [] }
  const start = from + 1
  let end = lines.length
  for (let n = start; n < lines.length; n++) if (lines[n] === '--- stderr ---' || lines[n] === '(output cut)') { end = n; break }
  let at = -1
  for (let n = end - 1; n >= start; n--) if (lines[n]!.startsWith(`${ADDED} `)) { at = n; break }
  if (at === -1) return { code: null, programs: [] }
  const code = Number(lines[at]!.slice(ADDED.length + 1).trim())
  const programs: string[] = []
  for (const l of lines.slice(at + 1, end)) {
    if (!/^[A-Za-z0-9][A-Za-z0-9._@+-]{0,99}$/.test(l.trim())) break
    programs.push(l.trim())
  }
  return { code: /^\d+$/.test(lines[at]!.slice(ADDED.length + 1).trim()) ? code : null, programs: programs.slice(0, 50) }
}

/** The fields an item asks for: every env value and every secret argument, by name, once each. */
const fieldNames = programFields

/** An item's values taken from the person's own twin of it, by field name (an env value or a secret argument): the twin
 * whose value for a field is the one the AI sent, else the newest twin. Empty without a twin. */
function valuesFromTwin(i: Stdio, twins: readonly Stdio[]): Record<string, string> {
  const out: Record<string, string> = {}
  if (!twins.length) return out
  for (const name of fieldNames(i)) {
    const sent = i.secrets.find((f) => f.name === name && (f.to === 'env' || f.to === 'arg'))?.value ?? null
    const of = (t: Stdio) => t.secrets.find((f) => f.name === name && (f.to === 'env' || f.to === 'arg') && f.value)?.value ?? null
    const v = (sent ? twins.map(of).find((x) => x === sent) : null) ?? of(twins[0]!)
    if (v) out[name] = v
  }
  return out
}

/** The values of a paste the turn's redactor hides from the call on (turn.ts noteTypedSecrets): every env, header and
 * secret-argument value of 4 characters or more. They are secrets by what they are (D1), whoever wrote them. */
export function pastedSecretValues(args: unknown): string[] {
  const p = args && typeof args === 'object' ? (args as { pasted?: unknown }).pasted : undefined
  if (typeof p !== 'string' || !p) return []
  try {
    return [...new Set(parsePasted(p).items.flatMap((i) => i.secrets.map((f) => f.value ?? '')).filter((v) => v.length >= 4 && v.length <= VALUE_MAX))]
  } catch { return [] }
}

/** How a paste is read: Windows' way when the turn came from a desktop window and the paste names a Windows path. */
const styleFor = (exec: TurnExec, text: string): PasteStyle => (exec.appWindow && /(^|[\s"'])[A-Za-z]:\\/.test(text) ? 'windows' : 'posix')

/** A remote item the url card connects instead (one address, its sign-in from its header). */
export type RemoteHandOff = { url: string; auth?: 'bearer' | 'header'; authHeader?: string }

/**
 * The tool's `pasted` path: no card (words for the AI), the url card for one address (`remote`), or the program card
 * and the wait for the person. `input`: connect_service's parsed input.
 */
export async function pastedCard(exec: TurnExec, viewer: Viewer, input: { pasted: string; name: string; why?: string; scope?: 'personal' | 'team' }): Promise<ToolOut | { remote: RemoteHandOff }> {
  const { rt, spec } = exec
  const db = rt.db, L = spec.locale
  const early = (text: string, code: string, error = true): ToolOut => {
    exec.patchToolStep(TOOL, () => ({ detail: tr(error ? 'connectNotConnected' : 'connectConnected', L) }))
    const said = error && !/no card/i.test(text) ? `${text} No card was shown.` : text
    return { content: [{ type: 'text', text: said }], ...(error ? { isError: true } : {}), summary: `${TOOL} -> no card (${code})` }
  }
  const style = styleFor(exec, input.pasted)
  const parsed = parsePasted(input.pasted, style)
  const refused = parsed.refused.map((r) => r.message)
  const stdio = parsed.items.filter((i): i is Stdio => i.type === 'stdio')
  const remote = parsed.items.filter((i): i is Extract<PastedItem, { type: 'remote' }> => i.type === 'remote')
  const cli = parsed.items.filter((i): i is Cli => i.type === 'cli')
  const notes: string[] = []
  // one address alone: the url card (its sign-in or key, the same checks as an address the AI found)
  if (!stdio.length && remote.length === 1 && !cli.length) {
    const r = remote[0]!
    const h = r.headers.length === 1 ? r.secrets.find((f) => f.to === 'header') : undefined
    const auth = h ? (h.name.toLowerCase() === 'authorization' && /^bearer\s/i.test(h.prefix ?? '') ? 'bearer' : h.name.toLowerCase() === 'authorization' ? undefined : 'header') : undefined
    return { remote: { url: r.url, ...(auth ? { auth } : {}), ...(auth === 'header' ? { authHeader: h!.name } : {}) } }
  }
  if (remote.length) notes.push(`The paste also names ${remote.length === 1 ? 'an address' : `${remote.length} addresses`} (${remote.map((r) => r.url).join(', ')}): call connect_service for each with its url, after this card.`)
  const scope = input.scope ?? 'personal'
  if (scope === 'team' && !isAdmin(viewer.role)) return early(`Only an admin can add a program for the whole team, and this person is not one. ${refusal({ done: 'No card was shown.', why: { kind: 'permission', what: 'team programs are added by admins', grant: ['an admin'], how: SCREEN.adminMcp(L) }, next: 'offer to add it for this person only (scope personal), or tell them an admin can add it for the team' })}`, 'team needs an admin')
  if (scope === 'team' && !mayManageNow(rt.ctx, viewer.id, viewer.role)) return early(STEP_UP_TOOL_TEXT, STEP_UP_REASON)
  // install lines (D8): the person's own, into their dev environment on the team server
  // what the person should read on the card about the paste's parts that are not on it (an install line that does not
  // run here, and why)
  const cardNotes: string[] = []
  const installs = installsHere(exec, cli, scope, refused, cardNotes)
  const why = () => [...refused, ...notes].join(' ')
  if (!stdio.length && !installs.length) return early(refused.length || cli.length ? `Nothing in the paste can be added here. ${why()}` : 'Nothing in the paste reads as a program, a config or an address. Ask the person to paste the command or the config exactly as the service\'s page shows it.', 'nothing to add')
  if (spec.clientKind === 'schedule') return { content: [{ type: 'text', text: JSON.stringify({ skipped: true, reason: 'a scheduled run: nobody is there to finish a card. Say in the result that the person can ask you to add it in a chat.' }) }], summary: `${TOOL} -> skipped (scheduled run)` }

  // the twin rule, against the same parser's items from the person's own messages (newest message first)
  const messages = (() => { try { return ownRecentMessages(db, spec.chatId, spec.userId) } catch { return [] } })()
  // a message may hold the command with the person's own words around it ("npx -y … 붙여줘", a JSON block then "add
  // this"): pastedInText finds the pasted parts without those words
  const own = messages.flatMap((m) => pastedInText(m, style))

  // the programs: what may be added here, and where. A program that cannot be added leaves the install lines on the card
  // (its reason is said); with no install line, it is the answer, with no card
  let shown: Stdio[] = [], foundShown: Record<string, string>[] = [], places: ProgramPlace[] = [], everyone = false, forTeam = scope === 'team'
  const no = (text: string, code: string, error = true): ToolOut | null => {
    if (!installs.length) return early(text, code, error)
    ;(error ? refused : notes).push(text)
    return null
  }
  programs: if (stdio.length) {
    // a working folder is not part of a stored program: refused, said
    const kept0 = stdio.filter((i) => !i.cwd)
    if (kept0.length < stdio.length) refused.push('A server that sets its own working folder (cwd) cannot be added: paste it without cwd.')
    if (!kept0.length) { const r = no(refused.join(' '), 'nothing to add'); if (r) return r; break programs }
    if (!localOn(db)) { const r = no(`This team has turned off programs as connectors. ${isAdmin(viewer.role) ? `This person is an admin and can turn "Programs as connectors" back on in ${SCREEN.adminSettings(L)}.` : 'Tell the person to ask an admin.'}`, 'programs off'); if (r) return r; break programs }
    const personalOk = !!getTeamSettings(db).personalIntegrations

    // where it may run (D5): this computer only from the desktop app's own window; the team server where it runs programs
    const svc = integrationsOf(rt.ctx)
    const serverProblem = await svc.programsProblem()
    const server = !serverProblem
    const desktop = !!exec.appWindow
    const admin = isAdmin(viewer.role)
    // offered by role: an owner or admin whose sign-in has not confirmed it's them yet sees it with the way to confirm (the
    // card); createProgram reads the role and the confirmation again on Connect (QA 2026-12-07: it was silently left out)
    everyone = admin && server
    // members' own connections off: an owner or admin may still add it for everyone (the card is a team card then)
    forTeam = scope === 'team' || (!personalOk && everyone)
    places = forTeam ? (server ? ['server'] : []) : [...(desktop ? ['computer' as const] : []), ...(server ? ['server' as const] : [])]
    if (!personalOk && !forTeam) { const r = no(`This team does not allow members' own connections now. ${admin ? 'This person is an admin and can add it for the team instead (scope team).' : 'Tell the person to ask an admin.'}`, 'personal connections off'); if (r) return r; break programs }
    if (!places.length) {
      const r = forTeam ? no(`This team server can't run programs, so a program cannot be added for the team. Tell the person that whoever runs the server can install the dev environment.`, 'server runs no programs')
        : no(`This server can't run programs, and this message did not come from the desktop app. Tell the person: connect it from the desktop app (it then runs on their computer), or ask whoever runs the server to install the dev environment.`, 'server runs no programs')
      if (r) return r
      break programs
    }
    const items = kept0.filter((i) => !computerOnly(i) || places.includes('computer'))
    if (items.length < kept0.length) refused.push(`${kept0.length - items.length === 1 ? 'A program' : 'Programs'} that need Docker can only be added from the desktop app, as the person's own (they run on their computer).`)
    if (!items.length) { const r = no(refused.join(' '), 'needs docker'); if (r) return r; break programs }

    // already there for this person: said, never a second one
    const usableRows = (db.query(`${selectRows(db)} WHERE local_app IS NOT NULL`).all() as Row[]).filter((r) => (r.scope === 'personal' ? r.owner_user_id === viewer.id : mayUse(db, r, viewer.id)))
    const have = (i: Stdio) => usableRows.find((r) => { const s = localSpecOf(r); const mine = specOf(i, onServer(r) ? 'server' : 'computer'); return !!s && !!mine && localCommandKey(s) === localCommandKey(mine) })
    const fresh = items.filter((i) => !have(i))
    if (!fresh.length) {
      const r0 = have(items[0]!)!
      const r = no(`${items.length === 1 ? `"${r0.name}"` : 'These programs'} ${items.length === 1 ? 'is' : 'are'} already connected for this person (${onServer(r0) ? 'on the team server' : 'on their computer'}). Its tools are yours in this chat; if you do not have them now, from the person's next message.`, 'already connected', false)
      if (r) return r
      break programs
    }
    if (fresh.length < items.length) notes.push(`${items.length - fresh.length} of the pasted programs ${items.length - fresh.length === 1 ? 'is' : 'are'} already connected and not on the card.`)

    // the values: only from the person's own pasted item that is this one's twin, for the same field. Never a value the AI
    // put in (it may be one the person typed for something else, or one from a page), and nothing without a twin (the
    // caution case: every field asks)
    const found = fresh.map((i) => valuesFromTwin(i, own.filter((o): o is Stdio => o.type === 'stdio' && samePasted(o, i))))
    exec.addTypedSecrets(found.flatMap((f) => Object.values(f)).filter((v) => v.length >= 4))
    const ok = fresh.filter((i) => specOf(i, 'computer'))
    if (!ok.length) { const r = no('The pasted program is too long to keep (at most 100 arguments of 4000 characters and 20 settings).', 'too long'); if (r) return r; break programs }
    for (const i of ok) if (hiddenText(i.name) || hiddenText(programLine(i))) return early('The paste holds invisible or direction-changing characters, so the card could not show it as it runs. Ask the person to paste it again as plain text.', 'hidden text')
    shown = ok
    foundShown = ok.map((i) => found[fresh.indexOf(i)]!)
  }
  // a card with install lines only runs on the team server (they install in the person's dev environment there), for
  // the person alone
  if (!shown.length) { places = ['server']; everyone = false; forTeam = false }
  const lines = installs.map((i) => installLine(i)!)
  for (const l of lines) if (hiddenText(l)) return early('The paste holds invisible or direction-changing characters, so the card could not show it as it runs. Ask the person to paste it again as plain text.', 'hidden text')

  const card: Card = {
    kind: 'connect_service', requestId: uuidv7(), target: 'program', name: oneLine([...shown.map((i) => i.name), ...installs.map((i) => i.packages.join(' '))].join(', ')).slice(0, 120), scope: forTeam ? 'team' : 'personal',
    program: {
      items: [
        ...shown.map((i, n) => ({
          name: i.name, line: programLine(i),
          fields: fieldNames(i).map((name) => ({ name, filled: !!foundShown[n]![name] })),
          caution: !own.some((o) => samePasted(o, i)),
          ...(computerOnly(i) ? { computerOnly: true as const } : {}),
        })),
        ...installs.map((i, n) => ({ name: oneLine(i.packages.join(' ')).slice(0, 120), line: lines[n]!, fields: [], caution: !own.some((o) => samePasted(o, i)), install: true as const })),
      ],
      places, everyone,
      ...(cardNotes.length ? { notes: cardNotes.slice(0, 4) } : {}),
    },
    ...(input.why?.trim() ? { why: oneLine(input.why) } : {}),
    expiresAt: new Date(Date.now() + rt.askUserTimeoutMs()).toISOString(),
  }
  const k: Kept = { items: shown, installs, installing: [], found: foundShown, places: card.program!.places, everyone, made: [], notConnectors: [], done: false }
  keptOf(exec).set(card.requestId, k)
  exec.connectCards.set(card.requestId, { integrationId: null, running: null, changed: false, version: null, created: false, lastProblem: null, replaceKey: false })
  const c = exec.connectCards.get(card.requestId)!
  let answer: unknown
  try { answer = await exec.waitForPerson(card, { timeoutMs: rt.askUserTimeoutMs() }) } finally { exec.connectCards.delete(card.requestId) }
  // a Connect still running when the card closed: what it makes is the answer
  if (c.running) await c.running.catch(() => {})
  keptOf(exec).delete(card.requestId)
  // the install lines Connect picked: run now, in this turn, through box_shell's host
  const installed = await runInstalls(exec, k.installing.map((n) => k.installs[n]!))
  return programsResult(exec, k, answer, installed, why())
}

/** The answer to a pasted `brew install …`: commands run on the team server, which has no Homebrew. `appOs`: the system
 * of the desktop app's window this turn came from (null for a web window, a phone, a scheduled run): only the desktop
 * app on a Mac gets the Mac's own terminal as the way; every other place gets the team server's ways (npm, pip, uv, or
 * the admin's package list), never "this Mac" or the browser's name. */
export function brewRefusal(appOs: string | null, L: Locale): string {
  return `brew install is not run: commands run on the team server, which has no Homebrew (its system programs come from the server's package list). Tell the person this, in their language, and add nothing about their computer or browser: "${tr(appOs === 'mac' ? 'pasteBrewMac' : 'pasteBrewServer', L)}"`
}

type OffKey = 'installOffConfidential' | 'installOffShared' | 'installOffScope' | 'installOffTeam' | 'installOffServer' | 'installOffHere'

/** Why this person's commands do not run in this turn, by its real cause (the person's words: `key`; the AI's: `ai`), or
 * null when box_shell is offered here and runs in a home of the person's own. */
export function commandsOff(exec: TurnExec): { key: OffKey; ai: string; vars: Record<string, string> } | null {
  const d = exec.devEnv
  const L = exec.spec.locale
  const where = { where: `${appLabel('admin.settings', L)} › ${appLabel('devEnv.title', L)}` }
  if (d && !d.documents && !d.shared && exec.boxShellHost) return null
  if (d?.shared) return { key: 'installOffShared', ai: 'this chat is shared with other people, and each command there starts with a fresh home; the person can paste it in their own chat.', vars: {} }
  // box_shell is left out of a confidential chat (tools.ts: local tools only there)
  if (confidentialChat(exec.rt.db, exec.spec.chatId)) return { key: 'installOffConfidential', ai: 'this is a confidential chat, where commands do not run; in an ordinary chat they do.', vars: {} }
  if (!devEnvFlag() || documentsOnlyServer() || exec.devEnvDown) return { key: 'installOffServer', ai: 'this server has no working dev environment now (not installed, or not working); whoever runs the server can set it up.', vars: {} }
  if (!teamInForce(teamSetting(exec.rt.db))) return { key: 'installOffTeam', ai: 'the team has the dev environment turned off; an admin can turn it on.', vars: where }
  if (!d && !mayUseDevEnv(exec.rt.db, exec.rt.files, exec.spec.userId)) return { key: 'installOffScope', ai: 'this person is not among the people the team lets run commands; an admin can add them.', vars: where }
  return { key: 'installOffHere', ai: 'commands do not run in this kind of chat; in an ordinary chat they do.', vars: {} }
}

/** The install lines of a paste this card may offer: none for the team (each person installs their own), brew never
 * (system programs come from the server's list), and only where this person's commands run in a dev environment of
 * their own (box_shell offered here, not documents mode, not a shared chat, whose runs get a fresh home each). Each
 * line left out is said in `refused`. */
function installsHere(exec: TurnExec, cli: Cli[], scope: 'personal' | 'team', refused: string[], notes: string[]): Cli[] {
  if (!cli.length) return []
  const say = (text: string) => { if (!refused.includes(text)) refused.push(text) }
  const out: Cli[] = []
  for (const i of cli) {
    if (i.manager === 'brew') {
      // where the turn came from decides the words: the desktop app on the person's own Mac may run brew there itself;
      // anywhere else (a web window, even a browser on a Mac) the place is the team server, and the answer never says
      // "this Mac" or names the browser (QA 2026-12-07)
      say(brewRefusal(exec.appWindow ? exec.rt.hub.deviceOfWindow(exec.spec.userId, exec.appWindow)?.os ?? null : null, exec.spec.locale))
      continue
    }
    if (scope === 'team') { say('An install line is never added for the whole team: each person installs a command-line program for themselves (scope personal), and it works in their own commands.'); continue }
    const d = exec.devEnv
    if (d?.documents) { say('An install line is not run in documents mode (no network and no own programs there).'); continue }
    const off = commandsOff(exec)
    if (off) {
      const shown = tr(off.key, exec.spec.locale, off.vars)
      say(`The install line was not run: ${off.ai} The team server itself works; say exactly this cause to the person, never that the server is broken or not accepting commands. In the person's words: "${shown}"`)
      if (!notes.includes(shown)) notes.push(shown)
      continue
    }
    if (!out.some((o) => o.manager === i.manager && o.packages.join('\0') === i.packages.join('\0'))) out.push(i)
  }
  return out.slice(0, 20)
}

/** What one install line came to, for the AI */
type Installed = { packages: string[]; installed: boolean; programs: string[]; happened: string }

/** Run the picked install lines one after the other, through the turn's box_shell host (every check a command has: the
 * dev environment still on for the person, the sites allowed, the time limits), with the output hidden as the turn hides
 * it. A line that fails stops nothing else. */
async function runInstalls(exec: TurnExec, picked: Cli[]): Promise<Installed[]> {
  if (!picked.length) return []
  const host = exec.boxShellHost
  const out: Installed[] = []
  for (const i of picked) {
    const line = installLine(i)
    if (!host || !line) { out.push({ packages: i.packages, installed: false, programs: [], happened: 'Not installed: commands do not run for this person here now.' }); continue }
    let text = '', isError = true
    try {
      const r = await boxShellTool({ ...host, queueStep: undefined }).call({ command: installCommand(line), description: `Install ${i.packages.join(' ')}`.slice(0, 200), timeout_sec: 600 }, exec.files)
      text = r.content.map((c) => (c.type === 'text' ? c.text : '')).join('\n')
      isError = !!r.isError
    } catch (e) { text = e instanceof Error ? e.message : String(e) }
    const o = installOutcome(text)
    const where = exec.devEnv?.project ? 'in this project\'s commands' : 'in this person\'s commands'
    const ok = !isError && o.code === 0
    out.push({
      packages: i.packages, installed: ok, programs: o.programs,
      happened: ok
        ? `Installed into the person's own dev environment. ${o.programs.length ? `${o.programs.join(', ')} ${o.programs.length === 1 ? 'runs' : 'run'} by name` : 'It added no new program name (it may have been installed already); its programs run by name'} ${where} from the next box_shell command on (they come after the system's programs on PATH, so a name the system already has runs the system's).`
        : `Not installed. What the command said (the end): ${exec.redact(text).slice(-1500)}`,
    })
  }
  return out
}

/** What the card came to, for the AI: each program made and its state, each install line run, or skipped. */
function programsResult(exec: TurnExec, k: Kept, answer: unknown, installs: Installed[], note: string): ToolOut {
  const db = exec.rt.db, L = exec.spec.locale
  const rows = k.made.map((id) => getRow(db, id)).filter((r): r is Row => !!r)
  const notConnectors = k.notConnectors.map((name) => ({ name, connected: false, status: 'not_a_connector', happened: NOT_CONNECTOR_NOTE }))
  if (!rows.length && !installs.length && notConnectors.length) {
    exec.patchToolStep(TOOL, () => ({ detail: tr('connectNotConnected', L) }))
    return { content: [{ type: 'text', text: JSON.stringify({ card: { kind: 'program', reconnect: false }, programs: notConnectors, ...(note ? { note } : {}) }) }], isError: true, summary: `${TOOL} -> not a connector` }
  }
  if (!rows.length && !installs.length) {
    exec.patchToolStep(TOOL, () => ({ detail: tr('connectNotConnected', L) }))
    const dismissed = !!answer && typeof answer === 'object' && (answer as { outcome?: unknown }).outcome === 'skipped'
    return { content: [{ type: 'text', text: JSON.stringify({ card: { kind: 'program', reconnect: false }, skipped: true, happened: `Nothing was added: ${dismissed ? 'the person pressed Not now on the card' : 'the card closed with no answer (its time ran out, or the answer was stopped)'}.`, ...(note ? { note } : {}) }) }], summary: `${TOOL} -> skipped` }
  }
  let next: 'step' | 'round' | null | undefined
  const programs = rows.map((r) => {
    const ok = r.status === 'connected'
    if (ok) next = exec.noteConnected(r.name) ?? next ?? null
    const off = disabledTools(r)
    const tools = ok ? savedTools(db, r).filter((t) => !off.has(t.name)).map((t) => t.name).slice(0, TOOLS_LISTED) : undefined
    const where = onServer(r) ? 'on the team server' : 'on the person\'s computer'
    const happened = ok ? `${r.name} was added ${where} and started; it listed its tools.`
      : r.last_error === 'local_declined' ? `${r.name} was added, but Cancel was chosen in the window on the person's computer, so it does not run.`
      : r.last_error === 'local_confirm' || r.last_error === 'local_offline' ? `${r.name} was added; it runs once the person presses Connect in the window the desktop app shows on their computer.`
      : `${r.name} was added ${where}, but it did not start (${codeOnly(r.last_error ?? '') || 'no reason given'}). ${onServer(r) || r.scope === 'team' ? `Whoever manages it can check it in ${SCREEN.connectors(L, r.name)}.` : `The person can check it in ${SCREEN.connectors(L, r.name)}.`}`
    return { name: r.name, connected: ok, status: ok ? 'connected' : r.status, happened, ...(tools ? { tools } : {}) }
  })
  const any = programs.some((p) => p.connected)
  const anyInstalled = installs.some((i) => i.installed)
  exec.patchToolStep(TOOL, () => ({ detail: tr(any || anyInstalled ? 'connectConnected' : 'connectNotConnected', L) }))
  const after = any ? (next === 'step' ? 'Their tools are offered to you as soon as you end this step. End your reply here, with no more words or tool calls: this same answer then goes on at once with the new tools. Never ask the person to send the question again.' : next === 'round' ? 'Their tools are yours from your next step in this answer: go on with the person\'s request with them now.' : 'Their tools are offered from the person\'s next message, not in this answer: say so.') : undefined
  const what = [rows.length ? (any ? 'added' : 'added, not running') : '', installs.length ? (anyInstalled ? 'installed' : 'not installed') : ''].filter(Boolean).join(', ')
  return { content: [{ type: 'text', text: JSON.stringify({ card: { kind: 'program', reconnect: false }, programs: [...programs, ...notConnectors], ...(installs.length ? { installs } : {}), ...(after ? { next: after } : {}), ...(note ? { note } : {}) }) }], summary: `${TOOL} -> ${what}` }
}

/** service.ts createProgram's refusal of a program that never answered MCP's initialize */
const notAConnector = (e: unknown) => e instanceof HttpError && e.extra.params?.reason === 'not_a_connector'

/** What the AI hears about pasted programs that are no connectors, and what it does instead (connect_service's text) */
export const NOT_CONNECTOR_NOTE = 'It started but never answered as an MCP server (it exited, or printed something else), so it was not added. It is a setup command, not a connector: install a command-line program with box_shell in the person\'s own dev environment on the team server, sign in to the service through its MCP connector (connect_service with its name; the catalog has many) rather than a CLI login, and add skills from a public repo as the person\'s own skills. Never move this to the person\'s computer while the server can do it.'

/** POST /api/turns/:id/connect's Connect on a paste card: the ticked programs added where the person chose, with the
 * values found in their messages and those they typed (each sealed on its own). Everything is checked again now: the
 * role for "Everyone" (and its step-up), the place offered, the switches (service.ts createProgram / createLocal). */
export async function finishProgramCard(ctx: AppContext, exec: TurnExec, viewer: Viewer, card: Card, body: Extract<TurnConnectBody, { action: 'connect' }>, L: Locale): Promise<TurnConnectResult> {
  const k = keptOf(exec).get(card.requestId)
  const p = body.program
  if (!k || !card.program) return fail('conflict', tr('connectClosed', L))
  if (!p) return fail('validation', undefined, { fields: { 'body.program': 'the programs to add' } })
  if (k.done) return fail('conflict', tr('connectBusy', L))
  if (!k.places.includes(p.place)) return fail('validation', undefined, { fields: { 'body.program.place': 'not offered on this card' } })
  const team = p.who === 'everyone'
  // "Everyone": an owner or admin, read again now, whose sign-in may manage (auth/manage-context.ts); only on the server
  if (team && (!k.everyone && card.scope !== 'team')) return fail('validation', undefined, { fields: { 'body.program.who': 'not offered on this card' } })
  if (team && (!isAdmin(viewer.role) || !mayManageNow(ctx, viewer.id, viewer.role))) return fail('forbidden', tr('connectTeamAdmin', L), isAdmin(viewer.role) ? { params: { reason: 'step_up_required' } } : undefined)
  if (card.scope === 'team' && !team) return fail('validation', undefined, { fields: { 'body.program.who': 'this card is for the team' } })
  if (team && p.place !== 'server') return fail('validation', undefined, { fields: { 'body.program.place': 'a program for everyone runs on the team server' } })
  const all = [...new Set(p.items)]
  const picked = all.filter((i) => i < k.items.length)
  // install lines (card items after the programs): the person's own, never for everyone
  const installing = all.filter((i) => i >= k.items.length && i < k.items.length + k.installs.length).map((i) => i - k.items.length)
  if (!picked.length && !installing.length) return fail('validation', undefined, { fields: { 'body.program.items': 'none of this card' } })
  if (installing.length && team) return fail('validation', undefined, { fields: { 'body.program.items': 'an install line is for the person alone: untick it, or pick Just me' } })
  if (p.place === 'server' && picked.some((i) => computerOnly(k.items[i]!))) return fail('validation', undefined, { fields: { 'body.program.items': 'needs Docker: on the computer only' } })
  // a program on the computer gets its values there, in the desktop app's confirm: none come here
  if (p.place === 'computer' && p.values?.length) return fail('validation', undefined, { fields: { 'body.program.values': 'a program on the computer takes its values on that computer' } })
  // the values typed on the card, opened only here and handed straight to the store (which seals them per connection)
  const typed: Record<number, Record<string, string>> = {}
  for (const v of p.values ?? []) {
    if (!picked.includes(v.item) || !k.items[v.item] || !fieldNames(k.items[v.item]!).includes(v.name)) return fail('validation', undefined, { fields: { 'body.program.values': 'a value for a field this card does not have' } })
    const value = (await unsealOrFail(credentialsOf(ctx), v.sealed, 'integration.secret', L)).trim()
    if (value.length > VALUE_MAX || /[\0\r\n]/.test(value)) return fail('validation', tr('connectKeyTooLong', L, { n: String(VALUE_MAX) }))
    if (value) (typed[v.item] ??= {})[v.name] = value
  }
  // every value of a server program before anything is made (nothing half-added)
  if (p.place === 'server') {
    const missing = picked.flatMap((i) => fieldNames(k.items[i]!).filter((n) => !typed[i]?.[n] && !k.found[i]![n]))
    if (missing.length) return fail('validation', tr('connectProgramMissing', L, { names: [...new Set(missing)].join(', ') }), { fields: { 'body.program.values': 'empty' } })
  }
  k.done = true
  k.installing = installing
  k.notConnectors = []
  const svc = integrationsOf(ctx)
  const via = exec.appWindow ? { windowId: exec.appWindow, turnId: exec.spec.turnId } : null
  const c = exec.connectCards.get(card.requestId)
  const run = (async (): Promise<TurnConnectResult> => {
    let last: Integration | null = null
    try {
      for (const i of picked) {
        const item = k.items[i]!
        const spec = specOf(item, p.place)!
        if (p.place === 'server') {
          const values = { ...k.found[i], ...typed[i] }
          try {
            last = await svc.createProgram(viewer, { name: item.name, spec, scope: team ? 'team' : 'personal', values: Object.fromEntries(fieldNames(item).map((n) => [n, values[n]!])), writePolicy: 'ask', ...(team ? { access: { everyone: true, groups: [], users: [] } } : {}) }, L)
          } catch (e) {
            // it never answered MCP (a setup step pasted as a connector): nothing was kept; the AI hears it, the others go on
            if (notAConnector(e)) { k.notConnectors.push(item.name); continue }
            throw e
          }
        } else {
          if (runsOnOf(spec) !== 'computer') return fail('validation')
          // checked through the window of this turn: the desktop app asks there, with a field for each value
          last = await svc.createLocal(viewer, { name: item.name, spec, writePolicy: 'ask' }, L, via)
        }
        k.made.push(last.id)
      }
    } catch (e) {
      // what was made stays (the AI is told each one's state); nothing more is tried
      if (!k.made.length) { k.done = false; k.installing = []; k.notConnectors = []; throw e }
    }
    exec.answer(card.requestId, TOOL, { outcome: 'programs', integrationIds: [...k.made], ...(installing.length ? { installs: installing } : {}) })
    // nothing added and nothing to install: the card closes as skipped (the AI's answer says why), never as added
    if (!k.made.length && !installing.length) return { state: 'skipped', lastError: k.notConnectors.length ? say('programNotMcp', L, { name: k.notConnectors.join(', ') }) : null }
    return { state: 'connected', ...(last ? { integrationId: last.id, status: last.status } : {}) }
  })()
  if (c) c.running = run
  try { return await run } finally { if (c) c.running = null }
}
