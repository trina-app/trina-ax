// A free-roam demo instance (docs/decisions/20261119-demo-free-roam-a.md): one visitor's own server, cloned from the
// demo company's snapshot and reached only through demo-gate, with the real AI until the demo limit. The demo file says
// so (DemoFile.kind "freeRoam"); app-config.ts readDemoFile accepts it only on a loopback listener with managed AI
// connections, no relay and the gate as the model upstream. This file is what such a server does at start, and what it
// counts: its one AI connection, the demo limit and the uploads. What it refuses is in ./guard.ts.
import crypto from 'node:crypto'
import path from 'node:path'
import { DEMO_BUSY_REASON, DEMO_LIMIT_DEFAULT, DEMO_REST_REASON, DEMO_UPLOAD_FILE_MAX, DEMO_UPLOAD_TOTAL_MAX, type ApiErrorBody, type DemoFile, type Locale } from '@mycel/shared/api'
import type { AppContext } from '../context'
import { isFreeRoam } from '../app-config'
import { setDemoLimit } from '../admin/budgets'
import { getSetting, setSetting } from '../admin/settings'
import { credentialsOf, connectionsChanged, listRows } from '../credentials/store'
import { insertRow } from '../credentials/service'
import { MEMBER_OWN_KEY, SHARED_SUBSCRIPTIONS_KEY } from '../credentials/policy'
import { DEMO_GATE_DIR, setDemoDenyRead } from '../tools/isolate'

/** the free-roam demo file, only on the development server it was accepted for (routes/demo.ts demoOf's rule) */
export function freeRoamOf(ctx: AppContext): DemoFile | null {
  const d = ctx.config.demo
  return d && isFreeRoam(ctx.config) && ctx.config.mode === 'dev' && ctx.config.deployment !== 'hosted' && !ctx.config.office ? d : null
}

export const demoLimitOf = (d: DemoFile): number => d.limitTokens ?? DEMO_LIMIT_DEFAULT
export const uploadFileMaxOf = (d: DemoFile): number => d.uploadFileMax ?? DEMO_UPLOAD_FILE_MAX
export const uploadTotalMaxOf = (d: DemoFile): number => d.uploadTotalMax ?? DEMO_UPLOAD_TOTAL_MAX

/** The one AI connection's name, as Admin › AI providers would show it (nobody in a free-roam demo sees that page). */
export const DEMO_AI_LABEL = 'Demo AI'

/**
 * The stand-in token of the "Demo AI" connection: in the token shape of its connection kind (credentials/validate.ts
 * CLAUDE_TOKEN_RE) and worth nothing. The demo gate, the instance's model upstream, holds the AI credential: it checks
 * the instance by the secret in its own address and puts the credential in the stand-in's place.
 */
export function dummyClaudeToken(): string {
  return 'sk-ant-oat01-demo' + crypto.randomBytes(32).toString('base64url')
}

/** The folders a free-roam instance's converters may not read: the demo gate's fixed folder and the ones the gate names
 * (MYCEL_DEMO_GATE_DIRS, colon-separated: its state and secret folders). */
export function freeRoamDenyRead(gateDirs: string | undefined): string[] {
  return [DEMO_GATE_DIR, ...(gateDirs ?? '').split(':').map((s) => s.trim()).filter((s) => path.isAbsolute(s) && s !== '/')]
}

/**
 * At start (routes/demo.ts register), only on a free-roam demo:
 * - the demo limit for the budget checks (admin/budgets.ts setDemoLimit);
 * - the team's AI is the one "Demo AI" connection: made when missing (a stand-in token), its marks cleared (a
 *   refusal never belongs to it: proxy/model-proxy.ts), every other connection switched off, team sharing of the
 *   stand-in's connection kind on and members' own connections off.
 * Never throws: a demo that cannot set its AI up shows "no AI connection", like any server without one.
 */
export function startFreeRoam(ctx: AppContext): void {
  const demo = freeRoamOf(ctx)
  if (!demo) return
  setDemoLimit(ctx.db, demoLimitOf(demo))
  // converters never read the demo gate's folders (its credential), also if the hosting user setup were wrong
  setDemoDenyRead(freeRoamDenyRead(process.env.MYCEL_DEMO_GATE_DIRS))
  try {
    if (getSetting(ctx.db, SHARED_SUBSCRIPTIONS_KEY) !== true) setSetting(ctx.db, SHARED_SUBSCRIPTIONS_KEY, true)
    if (getSetting(ctx.db, MEMBER_OWN_KEY) !== false) setSetting(ctx.db, MEMBER_OWN_KEY, false)
    ensureDemoAi(ctx)
  } catch (e) {
    ctx.log.error('free-roam demo: the demo AI connection could not be set up', { err: e })
  }
}

/** the "Demo AI" connection's id (made when missing); every other connection off */
export function ensureDemoAi(ctx: AppContext): string {
  const cc = credentialsOf(ctx)
  const ours = (r: { kind: string; label: string; owner_user_id: string | null }) => r.kind === 'anthropic-oauth' && r.owner_user_id === null && r.label === DEMO_AI_LABEL
  const id = listRows(ctx.db).find(ours)?.id ?? insertRow(cc, {
    kind: 'anthropic-oauth', label: DEMO_AI_LABEL, secret: { token: dummyClaudeToken() }, ownerUserId: null, priority: 0, assignments: [],
    // no expiry (a stand-in never runs out) and checked: the gate answers for it
    createdBy: null, expiresAt: null, checkedAt: new Date().toISOString(),
  })
  ctx.db.transaction(() => {
    // whatever a copy of the snapshot carried over: the stand-in is never refused, limited or switched off
    ctx.db.query("UPDATE engine_credentials SET disabled = 0, status = 'ok', status_code = NULL, limited_until = NULL, expires_at = NULL WHERE id = ?").run(id)
    ctx.db.query('DELETE FROM engine_credential_assignments WHERE credential_id = ?').run(id)
    ctx.db.query('UPDATE engine_credentials SET disabled = 1 WHERE id <> ? AND disabled = 0').run(id)
  })()
  connectionsChanged(cc)
  return id
}

/** Uploads counted so far on this instance (bytes), kept in the settings table so a restart keeps the count. */
const UPLOADED_KEY = 'demo.uploadedBytes'
export function uploadedBytes(ctx: AppContext): number {
  const v = getSetting<number>(ctx.db, UPLOADED_KEY)
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0
}
export function addUploadedBytes(ctx: AppContext, n: number): void {
  if (n > 0) setSetting(ctx.db, UPLOADED_KEY, uploadedBytes(ctx) + n)
}

// ---------------- what a visitor reads when an answer fails ----------------
// the demo gate answers the instance's model calls (docs/decisions/20261119-demo-free-roam-a.md): its daily cap, its
// pause and its AI account resting at a limit (with the time it comes back, error.resume_at) are a 403 budget_exceeded
// (proxy/model-proxy.ts turns it into a budget stop: demoRestError), every other failure a 503 "busy". Whatever the
// engine then says, the visitor reads one neutral line: nothing about an AI account, a plan or a provider limit.
const REST_TEXT: Record<Locale, string> = {
  ko: '라이브 데모가 잠시 멈춰 있어요. 몇 분 뒤에 다시 해 보세요. 그동안 데모 영상(https://youtu.be/-Nd5EiLh6z8)을 보거나 GitHub에서 코드(https://github.com/trina-app/trina-ax)를 읽어 보세요.',
  en: 'The live demo is paused for a moment. Try again in a few minutes. Meanwhile: watch the demo video (https://youtu.be/-Nd5EiLh6z8) or read the code on GitHub (https://github.com/trina-app/trina-ax).',
  id: 'Demo langsung dijeda sebentar. Coba lagi dalam beberapa menit. Sementara itu: tonton video demo (https://youtu.be/-Nd5EiLh6z8) atau baca kodenya di GitHub (https://github.com/trina-app/trina-ax).',
  ja: 'ライブデモは少しの間、一時停止しています。数分後にもう一度お試しください。その間に、デモ動画（https://youtu.be/-Nd5EiLh6z8）をご覧いただくか、GitHubでコード（https://github.com/trina-app/trina-ax）をお読みください。',
  es: 'La demostración en vivo está en pausa un momento. Vuelva a intentarlo en unos minutos. Mientras tanto: vea el video de la demostración (https://youtu.be/-Nd5EiLh6z8) o lea el código en GitHub (https://github.com/trina-app/trina-ax).',
  zh: '在线演示暂停片刻，请几分钟后再试。在此期间：可以观看演示视频（https://youtu.be/-Nd5EiLh6z8），或在 GitHub 上阅读代码（https://github.com/trina-app/trina-ax）。',
}
const BUSY_TEXT: Record<Locale, string> = {
  ko: '데모가 붐비고 있어요. 조금 뒤에 다시 해 보세요.',
  en: 'The demo is busy, try again in a bit.',
  id: 'Demo sedang sibuk, coba lagi sebentar lagi.',
  ja: 'デモが混み合っています。少ししてからもう一度お試しください。',
  es: 'La demostración está ocupada; vuelva a intentarlo en un momento.',
  zh: '演示繁忙，请稍后再试。',
}
/** the gate stopped the answer (its daily cap, its pause, or the AI account resting until a time): a budget stop, like
 * the demo limit, in its own words. `until` (ISO): when the gate expects the AI back; the web says it in the visitor's
 * own time (params.until), and nothing of the answer counts against the demo limit (the gate sent nothing upstream). */
export function demoRestError(locale: Locale, until?: string): ApiErrorBody {
  return { code: 'budget_exceeded', message: REST_TEXT[locale] ?? REST_TEXT.en, params: { reason: DEMO_REST_REASON, ...(until ? { until } : {}) } }
}
/** a free-roam answer's error as the visitor reads it: a budget stop (the demo limit, the gate's rest) as it is, any
 * other failure "The demo is busy, try again in a bit." (code kept, params dropped: they can name a limit's time) */
export function freeRoamTurnError(err: ApiErrorBody, locale: Locale): ApiErrorBody {
  if (err.code === 'budget_exceeded' && (err.params?.reason === 'demo_limit' || err.params?.reason === DEMO_REST_REASON)) return err
  return { code: err.code, message: BUSY_TEXT[locale] ?? BUSY_TEXT.en, params: { reason: DEMO_BUSY_REASON } }
}
