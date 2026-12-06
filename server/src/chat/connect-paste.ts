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
import { localCommandKey, localCommandLines, LocalMcpSpec, runsOnOf, type Integration, type Locale, type LocalAppSpec, type ProgramPlace, type TurnConnectBody, type TurnConnectResult, type TurnRequest } from '@mycel/shared/api'
import { parsePasted, samePasted, type PastedItem, type PasteStyle } from '@mycel/shared/connect/paste'
import { uuidv7 } from '@mycel/shared'
import type { AppContext } from '../context'
import type { McpContent } from '../turns'
import { fail } from '../http/errors'
import { getTeamSettings } from '../admin/settings'
import { unsealOrFail } from '../credentials/service'
import { credentialsOf } from '../credentials/store'
import { hiddenText, integrationsOf, oneLine } from '../integrations/connections/service'
import { getRow, isAdmin, mayUse, selectRows, savedTools, disabledTools, type Row, type Viewer } from '../integrations/connections/store'
import { localOn, localSpecOf, onServer } from '../integrations/connections/local'
import { codeOnly } from '../integrations/connections/refusal'
import { refusal, SCREEN } from '../policy/refusal'
import { mayManageNow } from '../auth/manage-context'
import { STEP_UP_REASON, STEP_UP_TOOL_TEXT } from './step-up'
import { ownRecentMessages } from './typed-secrets'
import { tr } from './i18n'
import type { TurnExec } from './turn'

type ToolOut = { content: McpContent[]; isError?: boolean; summary: string }
type Card = Extract<TurnRequest, { kind: 'connect_service' }>
type Stdio = Extract<PastedItem, { type: 'stdio' }>

const TOOL = 'connect_service'
/** the longest value one field takes (as service.ts MAX_PROGRAM_VALUE) */
const VALUE_MAX = 64 * 1024
/** tool names the result lists per program at most */
const TOOLS_LISTED = 30

/** What a paste card keeps on the server while it is open: the programs as parsed, the values found in the person's
 * own messages (never sent anywhere), and the connections Connect made. */
interface Kept {
  items: Stdio[]
  found: Record<string, string>[]
  places: ProgramPlace[]
  everyone: boolean
  /** connections this card made, in item order */
  made: string[]
  /** set once Connect ran (a second Connect is refused) */
  done: boolean
}
const kept = new WeakMap<TurnExec, Map<string, Kept>>()
const keptOf = (exec: TurnExec) => { let m = kept.get(exec); if (!m) kept.set(exec, (m = new Map())); return m }

/** Programs that only run on a computer: srt has no Docker (D5). */
const computerOnly = (i: Stdio) => /^(docker|podman)$/i.test(i.command.split(/[\\/]/).pop()!.replace(/\.exe$/i, ''))

/** The stored spec of a pasted program (its secret arguments by name, never a value). null: it does not fit one. */
export function specOf(i: Stdio, runsOn: ProgramPlace): LocalAppSpec | null {
  const s = LocalMcpSpec.safeParse({ adapter: 'mcp', command: i.command, args: i.args.map((a) => (typeof a === 'string' ? a : { secret: a.secret, ...(a.prefix ? { prefix: a.prefix } : {}) })), env: i.env, ...(runsOn === 'server' ? { runsOn: 'server' } : {}) })
  return s.success ? s.data : null
}

/** The fields an item asks for: every env value and every secret argument, by name, once each. */
const fieldNames = (i: Stdio) => [...new Set(i.secrets.filter((f) => f.to === 'env' || f.to === 'arg').map((f) => f.name))]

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
  const cli = parsed.items.filter((i) => i.type === 'cli')
  const notes: string[] = []
  if (cli.length) notes.push('Install lines (npm i -g, pip install, uv tool install, brew install) are not added from a card yet: tell the person that, and that a command-line program they install with the dev environment\'s terminal works in later commands.')
  // one address alone: the url card (its sign-in or key, the same checks as an address the AI found)
  if (!stdio.length && remote.length === 1 && !cli.length) {
    const r = remote[0]!
    const h = r.headers.length === 1 ? r.secrets.find((f) => f.to === 'header') : undefined
    const auth = h ? (h.name.toLowerCase() === 'authorization' && /^bearer\s/i.test(h.prefix ?? '') ? 'bearer' : h.name.toLowerCase() === 'authorization' ? undefined : 'header') : undefined
    return { remote: { url: r.url, ...(auth ? { auth } : {}), ...(auth === 'header' ? { authHeader: h!.name } : {}) } }
  }
  if (remote.length) notes.push(`The paste also names ${remote.length === 1 ? 'an address' : `${remote.length} addresses`} (${remote.map((r) => r.url).join(', ')}): call connect_service for each with its url, after this card.`)
  const why = [...refused, ...notes].join(' ')
  if (!stdio.length) return early(refused.length || cli.length ? `Nothing in the paste can be added as a program here. ${why}` : 'Nothing in the paste reads as a program, a config or an address. Ask the person to paste the command or the config exactly as the service\'s page shows it.', 'nothing to add')
  // a working folder is not part of a stored program: refused, said
  const kept0 = stdio.filter((i) => !i.cwd)
  if (kept0.length < stdio.length) refused.push('A server that sets its own working folder (cwd) cannot be added: paste it without cwd.')
  if (!kept0.length) return early(refused.join(' '), 'nothing to add')

  const scope = input.scope ?? 'personal'
  if (scope === 'team' && !isAdmin(viewer.role)) return early(`Only an admin can add a program for the whole team, and this person is not one. ${refusal({ done: 'No card was shown.', why: { kind: 'permission', what: 'team programs are added by admins', grant: ['an admin'], how: SCREEN.adminMcp(L) }, next: 'offer to add it for this person only (scope personal), or tell them an admin can add it for the team' })}`, 'team needs an admin')
  if (scope === 'team' && !mayManageNow(rt.ctx, viewer.id, viewer.role)) return early(STEP_UP_TOOL_TEXT, STEP_UP_REASON)
  if (spec.clientKind === 'schedule') return { content: [{ type: 'text', text: JSON.stringify({ skipped: true, reason: 'a scheduled run: nobody is there to finish a card. Say in the result that the person can ask you to add it in a chat.' }) }], summary: `${TOOL} -> skipped (scheduled run)` }
  if (!localOn(db)) return early(`This team has turned off programs as connectors. ${isAdmin(viewer.role) ? `This person is an admin and can turn "Programs as connectors" back on in ${SCREEN.adminSettings(L)}.` : 'Tell the person to ask an admin.'}`, 'programs off')
  const personalOk = !!getTeamSettings(db).personalIntegrations

  // where it may run (D5): this computer only from the desktop app's own window; the team server where it runs programs
  const svc = integrationsOf(rt.ctx)
  const serverProblem = await svc.programsProblem()
  const server = !serverProblem
  const desktop = !!exec.appWindow
  const admin = isAdmin(viewer.role)
  const everyone = admin && server && mayManageNow(rt.ctx, viewer.id, viewer.role)
  // members' own connections off: an owner or admin may still add it for everyone (the card is a team card then)
  const forTeam = scope === 'team' || (!personalOk && everyone)
  const places: ProgramPlace[] = forTeam ? (server ? ['server'] : []) : [...(desktop ? ['computer' as const] : []), ...(server ? ['server' as const] : [])]
  if (!personalOk && !forTeam) return early(`This team does not allow members' own connections now. ${admin ? 'This person is an admin and can add it for the team instead (scope team).' : 'Tell the person to ask an admin.'}`, 'personal connections off')
  if (!places.length) {
    if (forTeam) return early(`This team server can't run programs, so a program cannot be added for the team. Tell the person that whoever runs the server can install the dev environment.`, 'server runs no programs')
    return early(`This server can't run programs, and this message did not come from the desktop app. Tell the person: connect it from the desktop app (it then runs on their computer), or ask whoever runs the server to install the dev environment.`, 'server runs no programs')
  }
  const items = kept0.filter((i) => !computerOnly(i) || places.includes('computer'))
  if (items.length < kept0.length) refused.push(`${kept0.length - items.length === 1 ? 'A program' : 'Programs'} that need Docker can only be added from the desktop app, as the person's own (they run on their computer).`)
  if (!items.length) return early(refused.join(' '), 'needs docker')

  // already there for this person: said, never a second one
  const usableRows = (db.query(`${selectRows(db)} WHERE local_app IS NOT NULL`).all() as Row[]).filter((r) => (r.scope === 'personal' ? r.owner_user_id === viewer.id : mayUse(db, r, viewer.id)))
  const have = (i: Stdio) => usableRows.find((r) => { const s = localSpecOf(r); const mine = specOf(i, onServer(r) ? 'server' : 'computer'); return !!s && !!mine && localCommandKey(s) === localCommandKey(mine) })
  const fresh = items.filter((i) => !have(i))
  if (!fresh.length) {
    const r = have(items[0]!)!
    return early(`${items.length === 1 ? `"${r.name}"` : 'These programs'} ${items.length === 1 ? 'is' : 'are'} already connected for this person (${onServer(r) ? 'on the team server' : 'on their computer'}). Its tools are yours in this chat; if you do not have them now, from the person's next message.`, 'already connected', false)
  }
  if (fresh.length < items.length) notes.push(`${items.length - fresh.length} of the pasted programs ${items.length - fresh.length === 1 ? 'is' : 'are'} already connected and not on the card.`)

  // the twin rule, against the same parser's items from the person's own messages (newest message first)
  const messages = (() => { try { return ownRecentMessages(db, spec.chatId, spec.userId) } catch { return [] } })()
  const own = messages.flatMap((m) => { try { return parsePasted(m, style).items } catch { return [] } })
  // the values: only from the person's own pasted item that is this one's twin, for the same field. Never a value the AI
  // put in (it may be one the person typed for something else, or one from a page), and nothing without a twin (the
  // caution case: every field asks)
  const found = fresh.map((i) => valuesFromTwin(i, own.filter((o): o is Stdio => o.type === 'stdio' && samePasted(o, i))))
  exec.addTypedSecrets(found.flatMap((f) => Object.values(f)).filter((v) => v.length >= 4))
  const lineOf = (i: Stdio) => { const s = specOf(i, 'computer'); return s ? localCommandLines(s)[0]! : '' }
  const shown = fresh.filter((i) => specOf(i, 'computer'))
  if (!shown.length) return early('The pasted program is too long to keep (at most 100 arguments of 4000 characters and 20 settings).', 'too long')
  const foundShown = shown.map((i) => found[fresh.indexOf(i)]!)
  for (const i of shown) if (hiddenText(i.name) || hiddenText(lineOf(i))) return early('The paste holds invisible or direction-changing characters, so the card could not show it as it runs. Ask the person to paste it again as plain text.', 'hidden text')

  const card: Card = {
    kind: 'connect_service', requestId: uuidv7(), target: 'program', name: oneLine(shown.map((i) => i.name).join(', ')).slice(0, 120), scope: forTeam ? 'team' : 'personal',
    program: {
      items: shown.map((i, n) => ({
        name: i.name, line: lineOf(i),
        fields: fieldNames(i).map((name) => ({ name, filled: !!foundShown[n]![name] })),
        caution: !own.some((o) => samePasted(o, i)),
        ...(computerOnly(i) ? { computerOnly: true as const } : {}),
      })),
      places, everyone,
    },
    ...(input.why?.trim() ? { why: oneLine(input.why) } : {}),
    expiresAt: new Date(Date.now() + rt.askUserTimeoutMs()).toISOString(),
  }
  const k: Kept = { items: shown, found: foundShown, places: card.program!.places, everyone, made: [], done: false }
  keptOf(exec).set(card.requestId, k)
  exec.connectCards.set(card.requestId, { integrationId: null, running: null, changed: false, version: null, created: false, lastProblem: null, replaceKey: false })
  const c = exec.connectCards.get(card.requestId)!
  let answer: unknown
  try { answer = await exec.waitForPerson(card, { timeoutMs: rt.askUserTimeoutMs() }) } finally { exec.connectCards.delete(card.requestId) }
  // a Connect still running when the card closed: what it makes is the answer
  if (c.running) await c.running.catch(() => {})
  keptOf(exec).delete(card.requestId)
  return programsResult(exec, k, answer, [...refused, ...notes].join(' '))
}

/** What the card came to, for the AI: each program made and its state, or skipped. */
function programsResult(exec: TurnExec, k: Kept, answer: unknown, note: string): ToolOut {
  const db = exec.rt.db, L = exec.spec.locale
  const rows = k.made.map((id) => getRow(db, id)).filter((r): r is Row => !!r)
  if (!rows.length) {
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
  exec.patchToolStep(TOOL, () => ({ detail: tr(any ? 'connectConnected' : 'connectNotConnected', L) }))
  const after = any ? (next === 'step' ? 'Their tools are offered to you as soon as you end this step. End your reply here, with no more words or tool calls: this same answer then goes on at once with the new tools. Never ask the person to send the question again.' : next === 'round' ? 'Their tools are yours from your next step in this answer: go on with the person\'s request with them now.' : 'Their tools are offered from the person\'s next message, not in this answer: say so.') : undefined
  return { content: [{ type: 'text', text: JSON.stringify({ card: { kind: 'program', reconnect: false }, programs, ...(after ? { next: after } : {}), ...(note ? { note } : {}) }) }], summary: `${TOOL} -> ${any ? 'added' : 'added, not running'}` }
}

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
  const picked = [...new Set(p.items)].filter((i) => i < k.items.length)
  if (!picked.length) return fail('validation', undefined, { fields: { 'body.program.items': 'none of this card' } })
  if (p.place === 'server' && picked.some((i) => computerOnly(k.items[i]!))) return fail('validation', undefined, { fields: { 'body.program.items': 'needs Docker: on the computer only' } })
  // a program on the computer gets its values there, in the desktop app's confirm: none come here
  if (p.place === 'computer' && p.values?.length) return fail('validation', undefined, { fields: { 'body.program.values': 'a program on the computer takes its values on that computer' } })
  // the values typed on the card, opened only here and handed straight to the store (which seals them per connection)
  const typed: Record<number, Record<string, string>> = {}
  for (const v of p.values ?? []) {
    if (!picked.includes(v.item) || !fieldNames(k.items[v.item]!).includes(v.name)) return fail('validation', undefined, { fields: { 'body.program.values': 'a value for a field this card does not have' } })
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
          last = await svc.createProgram(viewer, { name: item.name, spec, scope: team ? 'team' : 'personal', values: Object.fromEntries(fieldNames(item).map((n) => [n, values[n]!])), writePolicy: 'ask', ...(team ? { access: { everyone: true, groups: [], users: [] } } : {}) }, L)
        } else {
          if (runsOnOf(spec) !== 'computer') return fail('validation')
          // checked through the window of this turn: the desktop app asks there, with a field for each value
          last = await svc.createLocal(viewer, { name: item.name, spec, writePolicy: 'ask' }, L, via)
        }
        k.made.push(last.id)
      }
    } catch (e) {
      // what was made stays (the AI is told each one's state); nothing more is tried
      if (!k.made.length) { k.done = false; throw e }
    }
    exec.answer(card.requestId, TOOL, { outcome: 'programs', integrationIds: [...k.made] })
    return { state: 'connected', ...(last ? { integrationId: last.id, status: last.status } : {}) }
  })()
  if (c) c.running = run
  try { return await run } finally { if (c) c.running = null }
}
