// The welcome steps' progress (docs/DECISIONS.md "W — Welcome steps", "X — Lean onboarding"; contract
// shared/src/api/onboarding-welcome.ts):
// one settings row of the team, so the steps resume on another device. The owner writes it, owners and admins read
// it. Everything below is synchronous, so a check and its write never interleave with another request's. A `team` step
// of a row written before the team type stopped being a step is kept, not read; so is a `pack` (the marketing pack an
// earlier version's steps installed, docs/DECISIONS.md "DS3").
//
// The row is read field by field: a field that does not read (a later release changed it, a hand edit) falls back to
// its default for display, and a write changes only the fields it sets, keeping everything else of the stored object
// as it was (unknown fields too). A recorded general pack counts as handled whatever its shape, so nothing resets it.
// A row that is not a JSON object at all is refused for writes (never replaced by a fresh one).
//
// Every team's start (docs/DECISIONS.md "M — One meeting note, everyone's own tasks", "W6", "Team folder basics",
// setupWelcomeTeam): the team's own group named after the team (the invite link puts joiners in it; its team room), made
// once with the owner in it, and the meeting notes and brand folders in shared/ (everyone in the team sees the company's
// own material), recorded in the row with `home: 'shared'`, so the steps never make them again by themselves. A row
// from before keeps them in the group's folder groups/<name>/ (its members read and write it): nothing is moved. No
// skill is installed (docs/DECISIONS.md "W6": a skill goes in only on a press that names it); the general pack's record
// is written with no paths for older builds.
import fs from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import {
  BRAND_FOLDER, BRAND_IMAGES_FOLDER, GENERAL_CARDNEWS_SKILL, GENERAL_DECK_SKILL, GENERAL_PROMO_SKILL, NOTES_FOLDER, SHARED_HOME, TeamGroupRef, TeamType, WELCOME_STEPS, WelcomeProgress, WelcomeStepState, normalizeWebsite,
  type Locale, type WelcomeTeamResult, type WelcomeUpdate,
} from '@mycel/shared/api'
import type { AppContext } from '../context'
import { getTeamSettings, setSetting, teamDefaultLocale } from '../admin/settings'
import { createGroupAs, groupFolder, groupIdByName } from '../admin/groups'
import { createDefaultFolders } from '../admin/folders'
import { fail } from '../http/errors'
import { authorize } from '../policy/authorize'
import { listTeamSkills, sameSkillName } from '../chat/skills'
import { componentC } from '../team-files/component'
import { readCompanyProfile } from './profile'
import { retireLegacyDefaultSkills } from './retired-skills'
import { startMySetup } from './my-setup'
import { NOT_CLI_SQL } from '../integrations/connections/local'

export const WELCOME_SETTING = 'onboarding.welcome'

type Raw = Record<string, unknown>
const isObj = (v: unknown): v is Raw => !!v && typeof v === 'object' && !Array.isArray(v)
const SharedShape = WelcomeProgress.shape.shared.unwrap().unwrap()
const GeneralShape = z.object({ at: z.string(), cardNewsPath: z.string().nullable().optional(), promoVideoPath: z.string().nullable().optional(), introDeckPath: z.string().nullable().optional() })

/** The stored row: none, an object, or something that is not an object (`raw` null with `row` true). */
function stored(ctx: Pick<AppContext, 'db'>): { row: boolean; raw: Raw | null } {
  const r = ctx.db.query('SELECT value FROM settings WHERE key = ?').get(WELCOME_SETTING) as { value: string } | null
  if (!r) return { row: false, raw: null }
  try {
    const v = JSON.parse(r.value) as unknown
    return { row: true, raw: isObj(v) ? v : null }
  } catch {
    return { row: true, raw: null }
  }
}

/** The team group the welcome steps made (`teamGroup.id` of the stored row), or null. Read by rooms/service.ts sync:
 * that group gets no team room (docs/DECISIONS.md "One room for the whole team"). Never throws. */
export function welcomeTeamGroupId(ctx: Pick<AppContext, 'db'>): string | null {
  try {
    const g = stored(ctx).raw?.teamGroup
    return isObj(g) && typeof g.id === 'string' ? g.id : null
  } catch { return null }
}

const pick = <T>(schema: z.ZodType<T>, v: unknown, d: T): T => {
  const r = schema.safeParse(v)
  return r.success ? r.data : d
}
const str = z.string()
const opt = z.string().nullable()

/** The progress as the API shows it: each field read on its own, defaults where one does not read. */
function view(raw: Raw, now: string): WelcomeProgress {
  const steps = isObj(raw.steps) ? raw.steps : {}
  return {
    startedAt: pick(str, raw.startedAt, now),
    updatedAt: pick(str, raw.updatedAt, now),
    teamType: pick(TeamType.nullable(), raw.teamType, null),
    // the AI step only when it was ever recorded (a row from before it, or an owner whose AI answered from the start,
    // reads as it did)
    steps: Object.fromEntries(WELCOME_STEPS.map((s) => [s, pick(WelcomeStepState.nullable(), steps[s], null)]).filter(([s, v]) => s !== 'ai' || v !== null)) as WelcomeProgress['steps'],
    resultChatId: pick(opt, raw.resultChatId, null),
    inviteShownAt: pick(opt, raw.inviteShownAt, null),
    site: pick(opt, raw.site, null),
    dismissedAt: pick(opt, raw.dismissedAt, null),
    finishedAt: pick(opt, raw.finishedAt, null),
    ...(typeof raw.doneShownAt === 'string' ? { doneShownAt: raw.doneShownAt } : {}),
    // the three-step version's team step, put off and never answered since
    ...(steps.team === 'skipped' && pick(TeamType.nullable(), raw.teamType, null) === null ? { teamSkipped: true } : {}),
    // recorded in any shape: installed (the steps never install again because of a field they cannot read); absent
    // until then, so rows from before read exactly as they did
    ...(raw.general === null || raw.general === undefined ? {} : { general: pick(GeneralShape, raw.general, { at: '' }) }),
    ...(() => { const g = pick(TeamGroupRef.nullable(), raw.teamGroup ?? null, null); return g ? { teamGroup: g } : {} })(),
    ...(raw.skillsLater === true ? { skillsLater: true } : {}),
    ...(() => { const sh = pick(SharedShape.nullable(), raw.shared ?? null, null); return sh ? { shared: sh } : {} })(),
  }
}

// `result` stays null: the first result is no longer a step (docs/DECISIONS.md "W5"), but the stored row is still a
// WelcomeProgress, and an older build that reads it after a rollback reads it as before (`pack` too: null, nothing
// installed by the steps)
const fresh = (now: string): Raw => ({
  startedAt: now, updatedAt: now, teamType: null,
  steps: { profile: null, result: null, skills: null, files: null, tools: null, invite: null },
  pack: null, resultChatId: null, inviteShownAt: null, site: null, dismissedAt: null, finishedAt: null,
})

/** The stored object to change: the row as it is (the deck's chat settled, settleDeck), or a fresh one when there is
 * none. A row that is not an object is refused: it is never replaced by a fresh one (that would forget the general
 * pack and the team group). */
function forWrite(ctx: Pick<AppContext, 'db'>, now: string): Raw {
  const s = stored(ctx)
  if (s.row && !s.raw) fail('conflict')
  if (!s.raw) return fresh(now)
  const raw = { ...s.raw, steps: isObj(s.raw.steps) ? { ...s.raw.steps } : {} }
  settleDeck(ctx, raw)
  return raw
}

/** The stored progress (the deck's chat settled, settleDeck), or null when the steps were never opened (or the row is
 * not an object). */
export function readWelcome(ctx: Pick<AppContext, 'db'>): WelcomeProgress | null {
  const s = stored(ctx)
  if (!s.raw) return null
  const raw = { ...s.raw, steps: isObj(s.raw.steps) ? { ...s.raw.steps } : {} }
  settleDeck(ctx, raw)
  return view(raw, new Date().toISOString())
}

// ---------------------------------------------------------------- the intro deck's chat (docs/DECISIONS.md "W5")
// Rows whose deck started on an earlier version (v6.1 or before; docs/DECISIONS.md "W6": nothing starts one now): the
// chat that version made is kept in the row's own field `deckChatId` (never shown), and became `resultChatId` once it
// held a message. Still read, so the end screen's deck line and the goal stay right for those rows.
const DECK_CHAT = 'deckChatId'
const chatThere = (ctx: Pick<AppContext, 'db'>, id: string, userId?: string) =>
  !!(userId ? ctx.db.query('SELECT 1 FROM chats WHERE id = ? AND user_id = ? AND deleted_at IS NULL').get(id, userId) : ctx.db.query('SELECT 1 FROM chats WHERE id = ? AND deleted_at IS NULL').get(id))
const holdsMessage = (ctx: Pick<AppContext, 'db'>, id: string) => !!ctx.db.query('SELECT 1 FROM chats c WHERE c.id = ? AND c.deleted_at IS NULL AND EXISTS (SELECT 1 FROM messages m WHERE m.chat_id = c.id)').get(id)

/** The deck's chat as it is now, on a copy of the row: the kept chat that holds its message becomes `resultChatId`; a
 * `resultChatId` recorded before this rule for a deck whose message never went (its chat there and empty, no first
 * result answered: old row (a) after a closed tab) goes back to being the kept chat. Never throws (a database without
 * chats reads the row as stored). */
function settleDeck(ctx: Pick<AppContext, 'db'>, raw: Raw): void {
  try {
    const steps = isObj(raw.steps) ? raw.steps : {}
    if (typeof raw.resultChatId === 'string' && (steps.result ?? null) === null && chatThere(ctx, raw.resultChatId) && !holdsMessage(ctx, raw.resultChatId)) {
      if (typeof raw[DECK_CHAT] !== 'string') raw[DECK_CHAT] = raw.resultChatId
      raw.resultChatId = null
    }
    const kept = raw[DECK_CHAT]
    if ((raw.resultChatId ?? null) === null && typeof kept === 'string' && holdsMessage(ctx, kept)) raw.resultChatId = kept
  } catch { /* as stored */ }
}

/** The name the intro deck runs by ("/intro-deck"): the folder of its SKILL.md. */
const deckName = (p: WelcomeProgress) => (p.general?.introDeckPath ?? GENERAL_DECK_SKILL).split('/').slice(-2, -1)[0] || 'intro-deck'

/** An intro deck really started (docs/DECISIONS.md "W5", the end screen's line): the deck's chat (`resultChatId`, or
 * the kept one) is there and holds the "/intro-deck" message, or a deck build was made in it. A first result of a row
 * from before (a card news, an ad copy) is no deck. */
export function deckStarted(ctx: Pick<AppContext, 'db'>): boolean {
  const s = stored(ctx)
  if (!s.raw) return false
  const p = readWelcome(ctx)!
  const cmd = `/${deckName(p)}`
  for (const id of new Set([p.resultChatId, s.raw[DECK_CHAT]].filter((x): x is string => typeof x === 'string'))) {
    if (!chatThere(ctx, id)) continue
    try {
      if (ctx.db.query('SELECT 1 FROM intro_deck_builds WHERE chat_id = ? LIMIT 1').get(id)) return true
    } catch { /* a database without deck builds */ }
    const said = ctx.db.query("SELECT substr(content, 1, 100) AS c FROM messages WHERE chat_id = ? AND role = 'user' ORDER BY created_at LIMIT 20").all(id) as { c: string }[]
    if (said.some((m) => m.c === cmd || m.c.startsWith(`${cmd} `) || m.c.startsWith(`${cmd}\n`))) return true
  }
  return false
}

/** The progress as the screens get it: the row and the facts read for them (`deckStarted`, `landingSkill`). */
/**
 * After the end, a step put off that got done elsewhere (fix/onboarding-after-setup): the company profile saved in
 * Admin, someone (not a guest) in the team besides the owners (the team menu's invites), a team or personal connection
 * connected in Connectors. Recorded done on a read, so the setup row stops naming it. Team files and skills have no
 * such fact here: they are done in their step. Never throws.
 */
function settlePutOff(ctx: AppContext, p: WelcomeProgress): WelcomeProgress {
  if (!p.finishedAt || p.dismissedAt) return p
  const done: string[] = []
  try {
    if (p.steps.profile === 'skipped') {
      const owner = ctx.db.query("SELECT id FROM users WHERE role = 'owner' AND deleted_at IS NULL ORDER BY created_at LIMIT 1").get() as { id: string } | null
      if (owner && readCompanyProfile(ctx.files, ctx.files.principal(owner.id))) done.push('profile')
    }
    if (p.steps.invite === 'skipped' && ctx.db.query("SELECT 1 FROM users WHERE role IN ('admin', 'member') AND guest = 0 AND deleted_at IS NULL LIMIT 1").get()) done.push('invite')
    if (p.steps.tools === 'skipped' && ctx.db.query(`SELECT 1 FROM integrations WHERE status = 'connected' AND ${NOT_CLI_SQL} LIMIT 1`).get()) done.push('tools')
    if (!done.length) return p
    const s = stored(ctx)
    if (!s.raw) return p
    const steps = isObj(s.raw.steps) ? { ...s.raw.steps } : {}
    for (const d of done) steps[d] = 'done'
    return save(ctx, { ...s.raw, steps }, new Date().toISOString())
  } catch (err) {
    ctx.log.warn('the put-off welcome steps were not checked', { err })
    return p
  }
}

export function welcomeOut(ctx: AppContext, p: WelcomeProgress | null): WelcomeProgress | null {
  if (!p) return p
  p = settlePutOff(ctx, p)
  let landing: string | null = null
  try { landing = landingSkill(ctx) } catch { /* none */ }
  return { ...p, deckStarted: deckStarted(ctx), landingSkill: landing }
}

const answered = (v: WelcomeStepState | null | undefined) => v === 'done' || v === 'skipped'
/** 회사 소개 answered (docs/DECISIONS.md "W6"): saved or put off. No deck is waited for any more: a row from before whose
 * profile was saved without a deck (old row (a)) is answered too, and gets its brand files once (brandOnRead). */
export const profileAnswered = (p: WelcomeProgress) => answered(p.steps.profile)
/** 회사 소개 answered, and 내 스킬, 팀 파일, 도구 연결 and the invite each done or put off; not while 내 스킬 waits for a
 * computer (skillsLater). A row already finished stays finished (`finishedAt`): 도구 연결, added later, never reopens
 * it. */
export const welcomeFinished = (p: WelcomeProgress) => profileAnswered(p) && answered(p.steps.skills) && answered(p.steps.files) && answered(p.steps.tools) && answered(p.steps.invite) && !p.skillsLater

/** What runs when a save ends the steps, or the owner's ✕ on them held (the merges that waited for them:
 * skills/share-merge.ts). Registered by the module that owns it, so this file needs no import of the chat runtime; a
 * hook that throws is logged, never fatal. */
type EndedHook = (ctx: AppContext, ownerId: string) => void
// kept on a hoisted function, not a module constant: share-merge.ts registers while the import cycle through the
// skill packs has not run this module's body yet
function endedHooks(): EndedHook[] { return ((endedHooks as unknown as { list?: EndedHook[] }).list ??= []) }
export function onWelcomeEnded(fn: EndedHook): void { if (!endedHooks().includes(fn)) endedHooks().push(fn) }
function finishedNow(ctx: Pick<AppContext, 'db' | 'log'> & Partial<AppContext>, ownerId: string): void {
  for (const fn of endedHooks()) {
    try { fn(ctx as AppContext, ownerId) } catch (err) { ctx.log?.warn('after the welcome steps ended: a hook failed', { err }) }
  }
}

/** Write the row; `finished` is true when this save just ended the steps (finishedAt set now). */
function saveRow(ctx: Pick<AppContext, 'db'>, raw: Raw, now: string): { progress: WelcomeProgress; finished: boolean } {
  let finished = false
  if (!view(raw, now).finishedAt && welcomeFinished(view(raw, now))) { raw.finishedAt = now; finished = true }
  raw.updatedAt = now
  setSetting(ctx.db, WELCOME_SETTING, raw)
  return { progress: view(raw, now), finished }
}
const save = (ctx: Pick<AppContext, 'db'>, raw: Raw, now: string): WelcomeProgress => saveRow(ctx, raw, now).progress

/** Whether a change of the owner's would finish the Welcome now (its steps' part only, nothing written): the step-up
 * gate of PATCH /api/onboarding/welcome refuses that outside the setup window, as finishing opens the end screen's hour
 * (routes/onboarding-welcome.ts). False when there is no row (that write is refused before) or it is finished already. */
export function welcomeWouldFinish(ctx: Pick<AppContext, 'db'>, u: WelcomeUpdate): boolean {
  if (u.finish) return true
  const s = stored(ctx)
  if (!s.raw) return false
  const now = new Date().toISOString()
  const raw: Raw = { ...s.raw, steps: isObj(s.raw.steps) ? { ...s.raw.steps } : {} }
  const p = view(raw, now)
  if (p.finishedAt) return false
  const steps = raw.steps as Raw
  if (u.step && (u.step.state === 'done' || p.steps[u.step.id] !== 'done')) { steps[u.step.id] = u.step.state; if (u.step.id === 'skills') delete raw.skillsLater }
  if (u.skillsLater && !u.step && p.steps.skills !== 'done') { steps.skills = 'skipped'; raw.skillsLater = true }
  return welcomeFinished(view(raw, now))
}

/** The Welcome's row is there (an 'own' write never makes one: routes/onboarding-welcome.ts). */
export const welcomeRowThere = (ctx: Pick<AppContext, 'db'>): boolean => stored(ctx).row

/** Apply one change of the owner's (an empty change only starts the progress). */
export function updateWelcome(ctx: Pick<AppContext, 'db' | 'log'> & Partial<AppContext>, userId: string, u: WelcomeUpdate): WelcomeProgress {
  const now = new Date().toISOString()
  const raw = forWrite(ctx, now)
  const p = view(raw, now)
  const steps = raw.steps as Raw
  // the owner's own change in the steps opens them (welcomeOpened): every PATCH /welcome sends, its automatic ones too
  // (the first visit's start, the AI step recorded as skipped on screen), so landing in the steps opens them, as a row
  // made by the first visit did before. Not a ✕ on "Continue setup" (`dismissed` alone): that declines the steps
  // without entering them
  const onlyDismiss = u.dismissed !== undefined && Object.entries(u).every(([k, v]) => k === 'dismissed' || v === undefined)
  if (raw[OPENED_AT] === null && !onlyDismiss) raw[OPENED_AT] = now
  if (u.resultChatId !== undefined) {
    // the deck's chat: one of the caller's own, not deleted; recorded once it holds a message (a page that sends it
    // later: settleDeck records the kept chat when its message is in)
    if (!chatThere(ctx, u.resultChatId, userId)) fail('not_found')
    if (holdsMessage(ctx, u.resultChatId)) raw.resultChatId = u.resultChatId
  }
  if (u.teamType) raw.teamType = u.teamType
  if (u.step) {
    // done stays done: going back to a step and putting it off again does not undo it. The AI step: `skipped` when it
    // was shown (AI was needed), `done` once AI answers the owner after that (docs/DECISIONS.md "W2")
    if (u.step.state === 'done' || p.steps[u.step.id] !== 'done') steps[u.step.id] = u.step.state
    // 내 스킬 가져오기 done or put off on a computer: no longer waiting for one
    if (u.step.id === 'skills') delete raw.skillsLater
  }
  if (u.skillsLater && !u.step) {
    // put off on a phone: skipped there, open again on a computer (never undoes a share that was done)
    if (p.steps.skills !== 'done') { steps.skills = 'skipped'; raw.skillsLater = true }
  }
  if (u.landing !== undefined) {
    // the invite opens one of the shared skills (바꾸기): nothing else
    if (!p.shared?.skills.some((x) => x.path === u.landing)) fail('validation', undefined, { fields: { 'body.landing': 'not a shared skill' } })
    raw.shared = { ...p.shared!, landing: u.landing }
  }
  if (u.inviteShown && !p.inviteShownAt) raw.inviteShownAt = now
  if (u.site !== undefined) {
    const site = normalizeWebsite(u.site)
    if (site) raw.site = site
  }
  if (u.dismissed !== undefined) raw.dismissedAt = u.dismissed ? (p.dismissedAt ?? now) : null
  // the end screen shows once
  if (u.doneShown && !p.doneShownAt) raw.doneShownAt = now
  if (u.finish) {
    // "자료 없이 해 볼게요": what is still open is put off, and the steps are over
    for (const s of WELCOME_STEPS) if (s !== 'ai' && p.steps[s] === null) steps[s] = 'skipped'
    delete raw.skillsLater
    if (!p.finishedAt) raw.finishedAt = now
  }
  const r = saveRow(ctx, raw, now)
  // the legacy "finish" sets finishedAt itself: it ends the steps too. The end screen is next: the owner's own card
  // ("My setup", my-setup.ts) starts now
  if (r.finished || (u.finish && !p.finishedAt)) {
    startMySetup(ctx, userId, now)
    finishedNow(ctx, userId)
  }
  // hiding the steps (✕) lets what waited for them go, but only once it holds: the setup row's toast can undo it
  if (u.dismissed && !p.dismissedAt) afterDismissHold(ctx, userId)
  return r.progress
}

// `openedAt` on the row: null while the row is only what the setup made (no step seen yet), the time of the owner's first
// move in the steps after that: any change of the steps but a ✕ alone (updateWelcome; /welcome itself sends one as it
// opens: the first visit's start or the AI step recorded on screen), the team's start (setupWelcomeTeam), the brand
// action (markWelcomeOpened). A row without the field (every row from before
// docs/decisions/20261119-welcome-steps-in-app.md) was made by the steps themselves: opened. A build from before that
// decision reads a row the setup made as any row (it does not know the field): opened.
const OPENED_AT = 'openedAt'

/** The owner opened the steps: a row is there and it is not one the setup made that nobody has opened yet. What
 * records a step or holds something back for the steps from outside them (an upload's 팀 파일, a pack install's 내 스킬,
 * a shared skill, the brand materials before a skill install, the merges that wait for the end, an admin's "sort the
 * team's files" row) needs this, as it needed a row before: a team whose steps were never opened is never changed by
 * them (security matrix: teamFilesLanded). */
export function welcomeOpened(ctx: Pick<AppContext, 'db'>): boolean {
  const s = stored(ctx)
  return !!s.raw && s.raw[OPENED_AT] !== null
}

/** The owner's own move in the steps (the brand action from the steps' page): the row is opened. updateWelcome and
 * setupWelcomeTeam open it too. */
export function markWelcomeOpened(ctx: Pick<AppContext, 'db' | 'log'>): void {
  try {
    const s = stored(ctx)
    if (!s.raw || s.raw[OPENED_AT] !== null) return
    setSetting(ctx.db, WELCOME_SETTING, { ...s.raw, [OPENED_AT]: new Date().toISOString() })
  } catch (err) { ctx.log.warn('the welcome steps were not marked opened', { err }) }
}

/**
 * The team was just made (POST /api/setup, auth/accounts.ts setup): the owner's welcome steps start here, so every
 * device resumes them (docs/decisions/20261119-welcome-steps-in-app.md). Before, the row was made only when /welcome
 * opened once, and an owner who went on in the desktop app (/open-app) never had one: Home's landing and the setup row
 * read none and showed nothing. `site`: the setup link's company website, normalized (anything else is dropped), for the
 * company profile step. A row already there (a restored backup, a second call) is kept as it is: only a site it lacks is
 * added. Never throws: the team exists whatever happens here, and /welcome still starts the row on its first visit.
 */
export function startWelcomeAtSetup(ctx: Pick<AppContext, 'db' | 'log'>, site: string | null | undefined): void {
  try {
    const s = stored(ctx)
    if (s.row && !s.raw) return
    const clean = site ? normalizeWebsite(site) : null
    if (s.raw && (!clean || typeof s.raw.site === 'string')) return
    const now = new Date().toISOString()
    // `openedAt: null`: made here, not opened yet (welcomeOpened); the owner's first move in the steps sets it
    const raw: Raw = s.raw ? { ...s.raw } : { ...fresh(now), [OPENED_AT]: null }
    if (clean) raw.site = clean
    raw.updatedAt = now
    setSetting(ctx.db, WELCOME_SETTING, raw)
  } catch (err) {
    ctx.log.warn('the welcome steps were not started at setup', { err })
  }
}

/**
 * How long a hidden setup row (✕) must stay hidden before it counts as the end of the steps for what waited for them
 * (docs/DECISIONS.md "W5": the merges into team skills). The row's undo toast lasts seconds; ✕ then undo inside this
 * starts nothing in the middle of the steps.
 */
export const DISMISS_HOLD_MS = 60_000
/** The steps were hidden (✕) at least DISMISS_HOLD_MS ago and not brought back. */
const dismissHeld = (p: WelcomeProgress, now = Date.now()) => !!p.dismissedAt && now - Date.parse(p.dismissedAt) >= DISMISS_HOLD_MS

/** After a ✕, once DISMISS_HOLD_MS passed: the steps' end hooks run if they are still hidden then (endHeldDismissal).
 * A server stopped meanwhile leaves it to the share sweep (skills/share-merge.ts startStaleMerges), which starts what
 * no longer waits. */
function afterDismissHold(ctx: Pick<AppContext, 'db' | 'log'> & Partial<AppContext>, ownerId: string): void {
  const t = setTimeout(() => endHeldDismissal(ctx, ownerId), DISMISS_HOLD_MS + 1000)
  ;(t as { unref?: () => void }).unref?.()
}

/** The steps hidden for good (✕ held, not finished): what waited for their end goes now. Idempotent (the hooks are). */
export function endHeldDismissal(ctx: Pick<AppContext, 'db' | 'log'> & Partial<AppContext>, ownerId: string, now = Date.now()): boolean {
  let p: WelcomeProgress | null
  try { p = readWelcome(ctx) } catch { return false }
  if (!p || p.finishedAt || !dismissHeld(p, now)) return false
  // the steps closed for good: the owner's own card ("My setup", my-setup.ts), its days from the ✕
  startMySetup(ctx, ownerId, p.dismissedAt!)
  finishedNow(ctx, ownerId)
  return true
}

/** The owner's welcome steps are under way (the row exists, not finished, not hidden for good) and `userId` is the
 * owner: merges into team skills wait for their end (skills/share-merge.ts). Steps hidden for at least DISMISS_HOLD_MS
 * hold nothing back: no setup row leads to them, so a merge waiting for them would wait for good. A ✕ still inside its
 * undo time holds them as before. */
export function welcomeUnfinishedFor(ctx: Pick<AppContext, 'db'>, userId: string): boolean {
  try {
    const owner = ctx.db.query("SELECT 1 FROM users WHERE id = ? AND role = 'owner' AND deleted_at IS NULL").get(userId)
    if (!owner) return false
    const p = readWelcome(ctx)
    return !!p && welcomeOpened(ctx) && !p.finishedAt && !dismissHeld(p)
  } catch { return false }
}

/** Does this team skill exist for the person (the file layer, their folder rules)? */
function skillThere(ctx: AppContext, userId: string | null, rel: string): boolean {
  try {
    const who = userId ? ctx.files.principal(userId) : null
    if (!who) return false
    return authorize(ctx.files.fx, ctx.files.rules(), who, rel, 'read', { mustExist: true }).st?.isFile() ?? false
  } catch { return false }
}

/**
 * The skill everything points at (docs/DECISIONS.md "W5"): the invite link, the goal card, the end screen. The shared
 * skill the invite opens (`shared.landing`) while it is there, else null: the invite link then lands on Home and the
 * end screen offers 홈으로 only (docs/DECISIONS.md "DS3": no pack skill stands in, a row's old 할 일 정리 included).
 * Never the intro deck: it is the owner's own first run, not the team's skill. `as`: whose view of the files decides
 * "there" (default: the first owner).
 */
export function landingSkill(ctx: AppContext, as?: string): string | null {
  const p = readWelcome(ctx)
  const path = p?.shared?.landing
  if (!p || !path) return null
  const who = as ?? ((ctx.db.query("SELECT id FROM users WHERE role = 'owner' AND deleted_at IS NULL ORDER BY created_at LIMIT 1").get() as { id: string } | null)?.id ?? null)
  const deck = new Set([GENERAL_DECK_SKILL, p.general?.introDeckPath].filter((x): x is string => !!x))
  return !deck.has(path) && skillThere(ctx, who, path) ? path : null
}

/** The skill "/<name>" runs for the team: the pack's own file, else another team skill of that name. */
function generalPath(skills: { path: string; name: string }[], own: string, name: string): string | null {
  return skills.find((s) => s.path === own)?.path ?? skills.find((s) => sameSkillName(s.name, name))?.path ?? null
}

/** Written into every new `general` record although nothing reads them: an older build (after a rollback) requires both
 * to read the record, and would otherwise fall back to its defaults and install the pack (docs/DECISIONS.md "DS3",
 * "W6"; the skills they named no longer ship). */
const OLD_GENERAL_FIELDS = { tasksPath: null, briefPath: null } as const

/** The meeting notes folder inside the team folder: made through the file screen's own "new folder" when missing. */
function ensureNotesFolder(ctx: AppContext, userId: string, rel: string): void {
  const r = authorize(ctx.files.fx, ctx.files.rules(), ctx.files.principal(userId), rel, 'write', { mustExist: false })
  if (!r.exists) componentC(ctx).files.mkdir(userId, rel)
}

/** The brand folder inside the team's home (shared/브랜드, or groups/<team>/브랜드 on a row from before "Team folder
 * basics"; localized) and its images folder, made when missing: the company intro, 회사 소개.md and the website's
 * pictures go there (docs/DECISIONS.md "N", "W6"); 회사 소개서, 카드뉴스 and 홍보 영상 read them. */
export function brandFoldersOf(ctx: AppContext, userId: string, folder: string, recorded?: string): { brandFolder: string; imagesFolder: string } {
  const locale = teamDefaultLocale(ctx.db)
  // the one recorded keeps its name when the team's language changes later (the page uploads into it)
  const brandFolder = recorded && recorded.startsWith(`${folder}/`) ? recorded : `${folder}/${BRAND_FOLDER[locale]}`
  const imagesFolder = `${brandFolder}/${BRAND_IMAGES_FOLDER[locale]}`
  ensureNotesFolder(ctx, userId, brandFolder)
  ensureNotesFolder(ctx, userId, imagesFolder)
  return { brandFolder, imagesFolder }
}

/** The company's material in shared/ (docs/DECISIONS.md "Team folder basics"): the notes and brand folders recorded
 * there, else new ones named in the team's language, made when missing. */
function sharedStart(ctx: AppContext, userId: string, recorded: TeamGroupRef | null): Pick<TeamGroupRef, 'notesFolder' | 'brandFolder' | 'home'> {
  const kept = recorded?.home === SHARED_HOME
  // shared/ missing on disk (a team folder made or restored by hand, a volume mounted empty: the likely hosted cause of a
  // team start that failed): the team's default folders again, which changes nothing that is there
  if (!fs.existsSync(path.join(ctx.files.fx.root, SHARED_HOME))) createDefaultFolders(ctx)
  const notesFolder = kept && recorded.notesFolder.startsWith(`${SHARED_HOME}/`) ? recorded.notesFolder : `${SHARED_HOME}/${NOTES_FOLDER[teamDefaultLocale(ctx.db)]}`
  ensureNotesFolder(ctx, userId, notesFolder)
  return { notesFolder, brandFolder: brandFoldersOf(ctx, userId, SHARED_HOME, kept ? recorded.brandFolder : undefined).brandFolder, home: SHARED_HOME }
}

/** The team's own group: the one these steps recorded while it is there, else a new one named after the team with the
 * owner in it. A group these steps did not make is never taken over, even with the team's name (an admin's group may
 * carry rules on other folders that the team link would hand to everyone who joins): a name already taken gets a
 * number ("Acme 2"). The company's material goes to shared/ (`home`), except on a row from before "Team folder basics"
 * whose group is still there: its notes and brand folders stay in the group's folder, as before. */
function teamGroupFor(ctx: AppContext, userId: string, recorded: TeamGroupRef | null, locale: Locale): TeamGroupRef {
  const notes = NOTES_FOLDER[teamDefaultLocale(ctx.db)]
  if (recorded) {
    const folder = groupFolder(ctx, recorded.id)
    const name = (ctx.db.query('SELECT name FROM groups WHERE id = ?').get(recorded.id) as { name: string } | null)?.name
    if (folder && name && recorded.home === SHARED_HOME) return { id: recorded.id, name, folder, ...sharedStart(ctx, userId, recorded) }
    if (folder && name) {
      const notesFolder = recorded.folder === folder ? recorded.notesFolder : `${folder}/${notes}`
      ensureNotesFolder(ctx, userId, notesFolder)
      return { id: recorded.id, name, folder, notesFolder, brandFolder: brandFoldersOf(ctx, userId, folder, recorded.folder === folder ? recorded.brandFolder : undefined).brandFolder }
    }
  }
  const team = getTeamSettings(ctx.db).teamName.trim().slice(0, 100) || 'Team'
  const name = !groupIdByName(ctx, team) ? team
    : [2, 3, 4, 5, 6, 7, 8, 9].map((n) => `${team.slice(0, 96)} ${n}`).find((n) => !groupIdByName(ctx, n)) ?? `${team.slice(0, 80)} ${Date.now()}`
  // the folders in shared/ first: a team start that fails there (a file where a folder goes, shared/ missing or not
  // writable) leaves no group behind, so asking again makes the same group, not "Acme 2", "Acme 3"… (QA: a hosted team's
  // start left no team group; the group made before the folders stayed while the row never recorded it)
  const start = sharedStart(ctx, userId, recorded)
  // no team room: the everyone room is the team's one room (docs/DECISIONS.md "One room for the whole team")
  const g = createGroupAs(ctx, userId, { name, memberIds: [userId], room: false }, locale)
  const folder = groupFolder(ctx, g.id)
  if (!folder) return fail('internal')
  return { id: g.id, name: g.name, folder, ...start }
}

/**
 * Every team's start, once (owner; the welcome steps call it when 회사 소개 is left, and the brand action when the group
 * is missing; docs/DECISIONS.md "W6"):
 * - no skill is installed. The general pack's record is written once so an older build (after a rollback) reads the
 *   pack as handled and installs nothing: a team that has skills under skills/general/ (an earlier version's steps, or
 *   the Skills page) is recorded as it is, with the paths it has; any other team gets `{ at, tasksPath: null,
 *   briefPath: null }` with no skill paths (`introDeckPath` absent: no deck is started);
 * - the team group: the recorded one while it exists, else a new one named after the team ("Acme 2" when the name is
 *   taken: a group these steps did not make is never taken over) with the owner in it; the meeting notes and brand
 *   folders in shared/ (`home`; made when missing, through the file layer), or in the group's folder on a row from
 *   before docs/DECISIONS.md "Team folder basics".
 * The old seeder's settings row gets its keys recorded as retired (a settings write, no files:
 * onboarding/retired-skills.ts).
 */
export function setupWelcomeTeam(ctx: AppContext, userId: string, locale: Locale): WelcomeTeamResult {
  const now = new Date().toISOString()
  const raw = forWrite(ctx, now)
  // the team's start comes from the steps (their page, or the brand action once they are opened): opened
  if (raw[OPENED_AT] === null) raw[OPENED_AT] = now
  let p = view(raw, now)
  if (!p.general) {
    const skills = listTeamSkills(ctx.files, ctx.files.principal(userId))
    if (skills.some((s) => s.path.startsWith('skills/general/'))) {
      // recorded as it is (the paths an older build reads); nothing is installed or brought back
      const cardNewsPath = generalPath(skills, GENERAL_CARDNEWS_SKILL, 'card-news')
      const promoVideoPath = generalPath(skills, GENERAL_PROMO_SKILL, 'promo-video')
      const introDeckPath = generalPath(skills, GENERAL_DECK_SKILL, 'intro-deck')
      raw.general = { at: now, ...OLD_GENERAL_FIELDS, ...(cardNewsPath ? { cardNewsPath } : {}), ...(promoVideoPath ? { promoVideoPath } : {}), ...(introDeckPath ? { introDeckPath } : {}) }
    } else raw.general = { at: now, ...OLD_GENERAL_FIELDS }
    delete raw.generalBlockedAt
    p = save(ctx, raw, now)
  }
  // an older build's seeder, run again later, adds none of the skills it knew (onboarding/retired-skills.ts); a settings
  // write that fails never stops the team's start (the server's start writes it too)
  try { retireLegacyDefaultSkills(ctx.db) } catch (e) { ctx.log.warn('the old default skills not recorded as retired in the welcome steps', { err: e }) }
  raw.teamGroup = teamGroupFor(ctx, userId, p.teamGroup ?? null, locale)
  return { progress: save(ctx, raw, now), install: null, outcome: 'already' }
}

// ---------------------------------------------------------------- the brand mark (docs/DECISIONS.md "W6")
// `brandAt`: the brand action (welcome-result.ts placeBrand) ran through once (the folders made, the website's pictures
// placed, 회사 소개.md written or the owner's files given). `brandTriedAt`: the server's own run on a read (brandOnRead)
// was tried once, whatever came of it. `brandOwnFiles`: the owner gave intro files once, so no 회사 소개.md is written
// beside them later (a 고치기 save after a reload sends none). All live in the row only (never shown).
export const BRAND_AT = 'brandAt'
export const BRAND_TRIED_AT = 'brandTriedAt'
export const BRAND_OWN_FILES = 'brandOwnFiles'

/** Record a mark of the brand action in the row (a row that is not an object is left alone). */
export function markBrand(ctx: Pick<AppContext, 'db'>, key: typeof BRAND_AT | typeof BRAND_TRIED_AT | typeof BRAND_OWN_FILES): void {
  const s = stored(ctx)
  if (!s.raw) return
  setSetting(ctx.db, WELCOME_SETTING, { ...s.raw, [key]: new Date().toISOString() })
}

/** The website the team's AI looked for the team logo on at the onboarding press (`teamIconAiSite`,
 * docs/decisions/20261128-team-icon-ai-assist.md): once per website, so a logo undone stays undone on a later save. */
export const TEAM_ICON_AI_SITE = 'teamIconAiSite'
export function teamIconAiTried(ctx: Pick<AppContext, 'db'>, website: string): boolean {
  return stored(ctx).raw?.[TEAM_ICON_AI_SITE] === website
}
export function markTeamIconAi(ctx: Pick<AppContext, 'db'>, website: string): void {
  const s = stored(ctx)
  if (!s.raw) return
  setSetting(ctx.db, WELCOME_SETTING, { ...s.raw, [TEAM_ICON_AI_SITE]: website.slice(0, 2000) })
}

/** The owner gave intro files on 회사 소개 once (`brandOwnFiles`). */
export function brandOwnFiles(ctx: Pick<AppContext, 'db'>): boolean {
  return typeof stored(ctx).raw?.[BRAND_OWN_FILES] === 'string'
}

/** The brand action ran through for this team (`brandAt`). */
export function brandDone(ctx: Pick<AppContext, 'db'>): boolean {
  return typeof stored(ctx).raw?.[BRAND_AT] === 'string'
}

/** The row the server runs the brand action for on a read, once (docs/DECISIONS.md "W6", review M6): unfinished, 회사
 * 소개 saved without a deck and without a first result, no brand mark, not tried on a read before. That is old row (a)
 * (saved on an earlier version), and a row of this version whose brand action failed at 저장하고 계속 (tried again once). */
export function wantsBrandOnRead(ctx: Pick<AppContext, 'db'>): boolean {
  const s = stored(ctx)
  const raw = s.raw
  if (!raw || typeof raw[BRAND_AT] === 'string' || typeof raw[BRAND_TRIED_AT] === 'string') return false
  const p = view({ ...raw, steps: isObj(raw.steps) ? { ...raw.steps } : {} }, new Date().toISOString())
  return !p.finishedAt && p.steps.profile === 'done' && !p.resultChatId && typeof raw[DECK_CHAT] !== 'string' && (p.steps.result ?? null) === null
}

/**
 * The skills an owner just shared from 내 스킬 가져오기 (docs/DECISIONS.md "SK", "W5"; server/src/skills/share.ts apply),
 * from the welcome step or from /skills/share/:id alike: any apply that went through (`went`: skills added, merges
 * started or waiting, the team rule, tools) marks 내 스킬 done (and no longer waiting for a computer); the skills added
 * go to `shared` in order (each path once), and the invite's skill is set once (`landing`: the first recommended one
 * added, else the first added; the owner changes it on the invite). Only while the steps' row exists and only for the
 * owner (an admin's share changes nothing here). Never throws: the share is done either way. Returns whether this save
 * just ended the steps (the hooks of onWelcomeEnded have run then).
 */
export function recordShared(ctx: Pick<AppContext, 'db' | 'log'> & Partial<AppContext>, userId: string, added: { path: string; title: string; recommended: boolean }[], went = added.length > 0): boolean {
  if (!went && !added.length) return false
  try {
    const owner = ctx.db.query("SELECT 1 FROM users WHERE id = ? AND role = 'owner'").get(userId)
    const s = stored(ctx)
    if (!owner || !s.raw || !welcomeOpened(ctx)) return false
    const now = new Date().toISOString()
    const raw: Raw = { ...s.raw, steps: isObj(s.raw.steps) ? { ...s.raw.steps } : {} }
    settleDeck(ctx, raw)
    const p = view(raw, now)
    if (added.length) {
      const skills = [...(p.shared?.skills ?? [])]
      for (const a of added) if (!skills.some((x) => x.path === a.path)) skills.push({ path: a.path, title: a.title })
      const landing = p.shared?.landing ?? added.find((a) => a.recommended)?.path ?? added[0]!.path
      raw.shared = { at: p.shared?.at ?? now, skills, landing }
    }
    ;(raw.steps as Raw).skills = 'done'
    delete raw.skillsLater
    const r = saveRow(ctx, raw, now)
    if (r.finished) { startMySetup(ctx, userId, now); finishedNow(ctx, userId) }
    return r.finished
  } catch (err) {
    ctx.log.warn('welcome shared skills not recorded', { err })
    return false
  }
}
