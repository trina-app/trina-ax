// A free-roam demo on screen (docs/decisions/20261119-demo-free-roam-web.md; the server side:
// docs/decisions/20261119-demo-free-roam-a.md). One visitor's own server behind demo-gate, signed in as the demo's one
// person, with the real AI until the demo limit. These are the plain rules the screens share; nothing here talks to the
// server (store/demo.ts reads GET /api/demo, components/demo/FreeRoam.tsx draws it).
import { SOURCE_CODE } from '@mycel/shared'
import { DEMO_BUSY_REASON, DEMO_LIMIT_REASON, DEMO_QUESTION_TOKENS, DEMO_REST_REASON, type ApiErrorBody, type Chat, type DemoInfo, type Locale, type Me, type Message } from '@mycel/shared/api'
import type { MessageKey } from '../i18n'
import { intlTag } from './format'

/**
 * Whether this server may be a demo server, so GET /api/demo is worth asking: signed out every server is asked once (the
 * sign-in page); signed in, a development server (`me.server.dev`), or a server whose feature row only a free-roam demo
 * has. A free-roam instance runs in dev mode with every dev flag hidden (`dev` false), and its feature row is all off on
 * a self-installed server (server/src/system/deployment.ts FREE_ROAM_OFF): a real self-installed server, office mode
 * and dev keep update and connected folders on, and the hosted service says `deployment: 'hosted'`. So a normal install
 * never gets the request.
 */
export function mayBeDemoServer(me: Me | null | undefined): boolean {
  if (!me) return true
  if (me.server.dev) return true
  const f = me.server.features
  return !!f && me.server.deployment !== 'hosted' && !f.selfUpdate && !f.connectedFolders && !f.connectionChange && !f.hostDiagnostics
}

export const isFreeRoam = (info: DemoInfo | null | undefined): info is DemoInfo & { kind: 'freeRoam' } => info?.kind === 'freeRoam'

/** The languages a free-roam demo can be in: the ones the demo company is written in and a snapshot can be built in,
 * scripts/demo/steepling/make.ts STEEPLING_LOCALES (demo-gate keeps one snapshot per language;
 * tests/unit/demo-company-seed.test.ts keeps the two lists equal). One instance's sign-in page offers fewer:
 * freeRoamSignInLocales. */
export const FREE_ROAM_LOCALES: readonly Locale[] = ['en', 'ko', 'ja', 'zh', 'es', 'id']

/**
 * The languages one free-roam instance's sign-in page offers (QA TC-5621): its own (the team default its snapshot was
 * built in, GET /api/demo `locale`: demo-gate denies GET /api/setup, QA TC-6790) and English. Not every one of FREE_ROAM_LOCALES: demo-gate runs only some
 * live (`pool.locales`, en and ko by default), and an en or ko instance has no ja, zh, es or id screens of its company.
 * Not known (an older server, a failed request): English only.
 */
export function freeRoamSignInLocales(own: Locale | null | undefined): readonly Locale[] {
  return own && own !== 'en' && FREE_ROAM_LOCALES.includes(own) ? ['en', own] : ['en']
}

/**
 * Whether the demo limit is used up (`out`): the limit dialog opens and every AI message box stops (store/demo.ts).
 * Nothing known: not out. The bar says what is left in questions only (demoQuestionsLeft): the % meter went with the
 * QA of 2026-11-22, which read "About 20% of your demo AI left" as vague.
 */
export function demoMeter(used: number | undefined, cap: number | undefined): { out: boolean } {
  if (!cap || cap <= 0 || used === undefined || !Number.isFinite(used)) return { out: false }
  return { out: Math.max(0, used) >= cap }
}

/**
 * About how many questions the visitor has left: floor((cap - used) / DEMO_QUESTION_TOKENS), never below 0, right to the
 * end (0 while the AI still answers reads "Almost out of questions"). Null when the bar says nothing about it: no limit
 * known, or the limit is used up (the line under the box says so).
 */
export function demoQuestionsLeft(used: number | undefined, cap: number | undefined): number | null {
  if (!cap || cap <= 0 || used === undefined || !Number.isFinite(used) || demoMeter(used, cap).out) return null
  return Math.max(0, Math.floor((cap - Math.max(0, used)) / DEMO_QUESTION_TOKENS))
}

/** The gate's new start opens the app at `/?fresh=1` (demo-gate, the successful start's 303). */
export const FRESH_PARAM = 'fresh'

/**
 * A new visitor's first page on a free-roam instance: the address carries `?fresh=1`. Every demo copy comes from one
 * snapshot, so every copy has the same user id, and what this browser keeps per user id (unsent drafts, queued sends,
 * the box's chips) would be the previous visitor's (QA 2026-11-22 D2). True when the parameter was there; it leaves the
 * address at once (history.replaceState, the router's own state kept), so a reload is not a new start.
 */
export function takeFreshStart(loc: Pick<Location, 'href'> | undefined = globalThis.location, history: Pick<History, 'replaceState' | 'state'> | undefined = globalThis.history): boolean {
  if (!loc?.href) return false
  let url: URL
  try { url = new URL(loc.href) } catch { return false }
  if (url.searchParams.get(FRESH_PARAM) !== '1') return false
  url.searchParams.delete(FRESH_PARAM)
  try { history?.replaceState(history.state, '', `${url.pathname}${url.search}${url.hash}`) } catch { /* the address keeps it; the cleanup still runs */ }
  return true
}

/** demo-gate's answer to a failed person switch: a 303 to `/?switch=failed` (POST /__demo/switch) */
export const SWITCH_PARAM = 'switch'

/**
 * The page after a person switch that failed: the address carries `?switch=failed` (the gate answers every failure that
 * way, without saying which check failed). True when it was there; it leaves the address at once, like `fresh`, so a
 * reload does not say it again.
 */
export function takeSwitchFailed(loc: Pick<Location, 'href'> | undefined = globalThis.location, history: Pick<History, 'replaceState' | 'state'> | undefined = globalThis.history): boolean {
  if (!loc?.href) return false
  let url: URL
  try { url = new URL(loc.href) } catch { return false }
  if (url.searchParams.get(SWITCH_PARAM) !== 'failed') return false
  url.searchParams.delete(SWITCH_PARAM)
  try { history?.replaceState(history.state, '', `${url.pathname}${url.search}${url.hash}`) } catch { /* the address keeps it */ }
  return true
}

/** Home's built-in suggestions when the demo file has none of its own (en and ko, the demo's first languages; the
 * others read the English ones through the i18n tables). */
export const BUILT_IN_SUGGESTIONS: readonly MessageKey[] = ['demo.free.chip.posts', 'demo.free.chip.reply', 'demo.free.chip.assets']
export const SUGGESTIONS_MAX = 4

/** one suggestion: the chip's short label and what it sends */
export interface FreeRoamSuggestion { label: string; prompt: string }

/**
 * Home's 2-4 suggestions (under the message box): the demo's own (GET /api/demo `freeRoam.suggestions`, from the demo content, in the
 * company's language: a label for the chip and the prompt it sends), else the person's questions from the demo file,
 * else the built-in ones (their words are the label and the prompt).
 */
export function freeRoamSuggestions(info: DemoInfo, t: (key: MessageKey) => string): FreeRoamSuggestion[] {
  const own: unknown = info.freeRoam?.suggestions
  const list = Array.isArray(own) ? own.flatMap((x): FreeRoamSuggestion[] => {
    const o = x as { label?: unknown; prompt?: unknown } | null
    const label = typeof o?.label === 'string' ? o.label.trim() : ''
    const prompt = typeof o?.prompt === 'string' ? o.prompt.trim() : ''
    return label && prompt ? [{ label, prompt }] : []
  }) : []
  const me = info.current ? info.personas.find((p) => p.key === info.current) : info.personas[0]
  const asked = (me?.questions ?? []).map((q) => q.trim()).filter(Boolean)
  // the other person the visitor switched to (the CEO): their own questions, the same question first, each with the
  // demo's chip label when one asks it (docs/decisions/20261205-demo-named-file-and-switch.md)
  if (me && me.key !== 'newHire' && asked.length) {
    return asked.slice(0, SUGGESTIONS_MAX).map((q) => ({ label: list.find((s) => s.prompt === q)?.label ?? q, prompt: q }))
  }
  if (list.length) return list.slice(0, SUGGESTIONS_MAX)
  const words = asked.length ? asked : BUILT_IN_SUGGESTIONS.map((k) => t(k))
  return words.slice(0, SUGGESTIONS_MAX).map((w) => ({ label: w, prompt: w }))
}

export type DemoReason = typeof DEMO_LIMIT_REASON | typeof DEMO_REST_REASON | typeof DEMO_BUSY_REASON | 'demo_fenced' | 'demo_upload'
const REASONS = new Set<string>([DEMO_LIMIT_REASON, DEMO_REST_REASON, DEMO_BUSY_REASON, 'demo_fenced', 'demo_upload'])

/** the free-roam reason of a refusal or a failed answer (params.reason), or null */
export function demoReason(err: Pick<ApiErrorBody, 'params'> | null | undefined): DemoReason | null {
  const r = err?.params?.reason
  return typeof r === 'string' && REASONS.has(r) ? (r as DemoReason) : null
}

/** The web's own words for a failed answer of a free-roam demo (the server sends the same in the person's language;
 * the screen says them from its own tables, like every other answer error). */
export function demoAnswerKey(err: Pick<ApiErrorBody, 'params'> | null | undefined): MessageKey | null {
  const r = demoReason(err)
  return r === DEMO_LIMIT_REASON ? 'demo.free.limit.title' : r === DEMO_REST_REASON ? 'demo.free.rest' : r === DEMO_BUSY_REASON ? 'demo.free.busy' : null
}

/** When the gate expects the AI back after a rest stop (params.until, an ISO time: demo-gate's account at its limit or
 * its daily cap), or null (not a rest stop, or no time known: the pause has none). */
export function demoRestUntil(err: Pick<ApiErrorBody, 'params'> | null | undefined): string | null {
  if (demoReason(err) !== DEMO_REST_REASON) return null
  const u = err?.params?.until
  return typeof u === 'string' && Number.isFinite(Date.parse(u)) ? u : null
}

/** "14:30" (in the visitor's own clock), with the day when it is not today: "Dec 5, 14:30" */
export function formatRestTime(iso: string, locale: Locale, now = new Date()): string {
  const d = new Date(iso)
  const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate()
  return new Intl.DateTimeFormat(intlTag(locale), sameDay ? { hour: 'numeric', minute: '2-digit' } : { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(d)
}

/**
 * The words of a free-roam answer's stop or failure, or null when it is none of the demo's: the demo limit, "the AI is
 * resting, try again around 14:30, look around meanwhile" (a rest with a known time: 12-04 review, the visitor read
 * "busy" on every try while the bar still counted questions), the rest without a time, or "busy".
 */
export function demoAnswerText(err: Pick<ApiErrorBody, 'params'> | null | undefined, t: (key: MessageKey, params?: Record<string, string | number>) => string, locale: Locale, now = new Date()): string | null {
  const until = demoRestUntil(err)
  if (until && Date.parse(until) > now.getTime()) return t('demo.free.restUntil', { time: formatRestTime(until, locale, now) })
  const key = demoAnswerKey(err)
  return key ? t(key, { repo: SOURCE_CODE.repository }) : null
}

/**
 * Home's suggestion sent again after it failed (12-04 review: a chip pressed again made a second chat with the same
 * question, side by side in the history): the visitor's own chat that asked exactly this and whose last answer failed,
 * to try again there. Null: none, so a new chat as before.
 */
export function failedChatFor(chats: readonly Pick<Chat, 'id' | 'title' | 'projectId' | 'lastOutcome' | 'deletedAt' | 'sideRoomId'>[], prompt: string): string | null {
  const want = prompt.trim()
  if (!want) return null
  return chats.find((c) => c.lastOutcome === 'error' && !c.projectId && !c.deletedAt && !c.sideRoomId && c.title.trim() === want)?.id ?? null
}

/** that chat's answer to try again: its last message, an answer that failed; else null (something came after it) */
export function failedAnswerOf(messages: readonly Pick<Message, 'id' | 'role' | 'status'>[]): string | null {
  const last = messages.at(-1)
  return last && last.role === 'assistant' && last.status === 'error' ? last.id : null
}

/** Settings sections a free-roam visitor never sees: which AI account answers and how much it used (usage, AI
 * providers), the outside AI apps' page (the server's own connection details), the dev environment's sites, Security &
 * devices (the password and the signed-in devices: the account is the demo's, server/src/demo/guard.ts refuses both) and
 * Apps (the phone and computer apps connect to a team's address; a demo instance has none to give). */
export const FREE_ROAM_HIDDEN_SETTINGS: ReadonlySet<string> = new Set(['usage', 'providers', 'ai-apps', 'dev-env-sites', 'security', 'apps'])
/** pages under a Settings section a free-roam visitor never opens, even by address: deleting the demo's account, the
 * password and the devices (the server refuses each) */
export const FREE_ROAM_HIDDEN_PAGES: ReadonlySet<string> = new Set(['account-delete', 'security-password', 'security-devices'])

/** "Continue as {name}" on the sign-in page: demo-gate signs the visitor back in as the demo's person on their own
 * instance (POST /__demo/resume, same origin); anything but a 2xx goes to its start instead (GET /__demo/start, which
 * leads to the gate's landing page). */
export const FREE_ROAM_RESUME_PATH = '/__demo/resume'
export const FREE_ROAM_START_PATH = '/__demo/start'
/** "Switch person" (the bar, when the copy has more than one person): a same-origin form POST to demo-gate with
 * `who=<persona key>`; the gate signs that person in on the visitor's own copy and answers 303 `/` (or
 * `/?switch=failed`). The page loads again as them. */
export const FREE_ROAM_SWITCH_PATH = '/__demo/switch'

/** Submit the switch to demo-gate as a plain form POST (the browser follows the 303 and loads the app as that person). */
export function submitFreeRoamSwitch(who: string, doc: Document = document): void {
  const form = doc.createElement('form')
  form.method = 'POST'
  form.action = FREE_ROAM_SWITCH_PATH
  form.hidden = true
  const input = doc.createElement('input')
  input.type = 'hidden'
  input.name = 'who'
  input.value = who
  form.appendChild(input)
  doc.body.appendChild(form)
  form.submit()
}

/** Ask the gate to sign the visitor back in, then open the app; on a failure (or no answer) the gate's start. */
export async function resumeFreeRoam(o: { fetch?: typeof fetch; go?: (to: string) => void } = {}): Promise<void> {
  const go = o.go ?? ((to: string) => window.location.assign(to))
  try {
    const res = await (o.fetch ?? fetch)(FREE_ROAM_RESUME_PATH, {
      method: 'POST', credentials: 'same-origin', cache: 'no-store',
      headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: '',
    })
    go(res.ok ? '/' : FREE_ROAM_START_PATH)
  } catch {
    go(FREE_ROAM_START_PATH)
  }
}
