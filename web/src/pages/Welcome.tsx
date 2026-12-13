// The welcome steps for the owner who just made the team (docs/DECISIONS.md "W — Welcome steps", "X — Lean
// onboarding", "W2 — AI connection first", "K — 내 스킬 가져오기", "W5 — Onboarding v5", "W6 — Onboarding v6"): AI 연결
// (only while no AI answers the owner) → 회사 소개 → 내 스킬 → 팀 파일 → 도구 연결 → 팀원 초대 → 준비 끝났어요. 회사
// 소개 saves the profile only: its "저장하고 계속" puts the website's pictures and 회사 소개.md into the team's brand
// folder (POST /api/onboarding/welcome/brand, no AI), and nothing starts by itself: no deck, no chat, no skill (one line
// under the button says what goes where). 회사 소개 needs AI, so without it the AI step opens in its place, never in
// front of the later steps; "나중에 하기" there leaves the steps (Home shows its connect card, the setup row
// says "AI 연결하기"). 팀이 쓸 도구 (components/onboarding/ToolsStep.tsx) is on every team; a phone walks past it and records
// it as put off. Every step can be put off; the progress is kept on the server (store/welcome.ts), so the steps resume
// where they stopped, on any device, from the setup row at the top of the lists (components/onboarding/SetupRow.tsx) or a
// landing (W4). The end screen shows once, with one press to make a first result with a skill the team has.
//
// Leaving the first step sets up every team once (a group named after the team with its folders, POST
// /api/onboarding/welcome/team; no pack is installed); the server keeps every guarantee.
//
// On a phone (below 768 px; QA TC-271) the steps are a full-screen flow: no tab bar (lib/tabs.ts hidesTabs), one bar of
// their own (‹ · "2/4 스킬" · 나중에), and each step its own history entry (`?step=`, a push per step; lib/screens.ts names
// the step before as its parent), so ‹, the iPhone app's edge swipe and Android's Back all go to the step before, and
// from the first step out to where the steps were opened from. Arriving in the middle (Home's row, a landing) puts the
// steps before under it. 나중에 leaves the steps to where they were opened from (Home when nothing was), recording
// nothing. The bar and the Home row count only the steps a phone shows (lib/welcome.ts countedSteps). A computer keeps
// the steps in one entry with its "← 이전".
import clsx from 'clsx'
import { ArrowLeft, Check, CircleAlert, Loader2, Paperclip } from 'lucide-react'
import { useEffect, useRef, useState, type DragEvent, type ReactNode, type RefObject } from 'react'
import { parsePath, useLocation, useNavigate } from 'react-router-dom'
import { WELCOME_BRAND_FILES_MAX, profileName, SLACK, teamHome, WELCOME_COUNTED, skillLabel, uuidv7, type CompanyProfile, type WelcomeProgress, type WelcomeStep, type WelcomeStepState } from '@mycel/shared/api'
import { api, API, ApiError, errorText } from '../lib/api'
import { useGoBack } from '../lib/back'
import { markBusy } from '../lib/busy'
import { joinPath } from '../lib/paths'
import { stackNow, type Scr } from '../lib/screenHistory'
import { sameScreen, useScreenName } from '../lib/screens'
import { setupSite } from '../lib/setupLink'
import { uploadErrorText, uploadFile, type UploadProgress } from '../lib/upload'
import { APP_CONNECTORS, CONNECTORS } from '../lib/connectors'
import { useFolderWords } from '../lib/folderLabels'
import { builtInName } from '../lib/googleApps'
import { connectionRowStatus } from '../lib/integrations'
import { slackView } from '../lib/slackState'
import { countedSteps, inviteSkill, markStepsSeen, needsAi, nextStep, offeredHere, phoneSkips, prevStep, putOffSteps, resumeStep, setupReturnStep, skillNameOf, stepAfter, stepDone, stepPosition, wantsTeam } from '../lib/welcome'
import { useLocale, useT, type MessageKey } from '../i18n'
import { useAiAccess } from '../store/aiAccess'
import { isOwner, useMe, useMeStrict, useSession } from '../store/session'
import { stepUpPending } from '../lib/stepUp'
import { openStepUp } from '../components/stepup/StepUpDialog'
import { useMemberWelcome } from '../store/memberWelcome'
import { toast } from '../store/ui'
import { useWelcome } from '../store/welcome'
import { watchSiteRun } from '../lib/teamIconSiteRun'
import { ConnectAiButton, ConnectAiPanel } from '../components/onboarding/ConnectAi'
import { InviteStep, sharedForInvite } from '../components/onboarding/InviteStep'
import { TeamChatQuestion } from '../components/onboarding/TeamChatQuestion'
import ProfileStep from '../components/onboarding/ProfileStep'
import { CompanyCard, useBrandPreview, type BrandPreviewState } from '../components/onboarding/CompanyCard'
import { setupRows, SkillsStep } from '../components/onboarding/SkillsStep'
import { TeamFilesStep } from '../components/onboarding/TeamFilesStep'
import { ToolsStep } from '../components/onboarding/ToolsStep'
import { UploadLabel } from '../components/UploadLabel'
import { PhonePageBar } from '../components/phone/PhonePageBar'
import { Button, ErrorNote, Modal, Skeleton, useMediaQuery } from '../components/ui'
import { PhonePickButton, useDevicePick } from '../components/DevicePick'
import { StoragePlansLink, storagePlansUrl } from '../components/StoragePlansLink'

export default function Welcome() {
  const me = useMeStrict()
  // the owner made the team and walks through these; anyone else goes Home, where their own welcome card opens again
  // (the address read as "show me the welcome": QA 12-02 #75, it used to drop them on Home without a word)
  if (!isOwner(me)) return <WelcomeAgain />
  return <WelcomeSteps />
}

/** The address was opened by the person (typed, a bookmark, a link from outside: the page's first entry), not reached
 * by one of the app's own redirects or links (OpenApp, a resume link, a skill share's way to the setup): only then is
 * /welcome read as "show me the welcome again", which restarts the card's days and brings back one they hid. */
export const directVisit = (key: string) => key === 'default'

/** /welcome for anyone but the owner: on a direct visit their My setup card back on Home (store/memberWelcome.ts
 * again), then Home; reached from inside the app, just Home. */
function WelcomeAgain() {
  const navigate = useNavigate()
  const { key } = useLocation()
  useEffect(() => {
    let live = true
    if (!directVisit(key)) { navigate('/', { replace: true }); return }
    void useMemberWelcome.getState().again().finally(() => { if (live) navigate('/', { replace: true }) })
    return () => { live = false }
  }, [navigate, key])
  return null
}

/** What the page shows: a step, or the end screen ("준비 끝났어요", once). */
type Screen = WelcomeStep | 'done'

const STEP_LABEL: Partial<Record<WelcomeStep, MessageKey>> = { ai: 'welcome.progress.ai', profile: 'welcome.progress.profile', skills: 'welcome.progress.skills', files: 'welcome.progress.files', tools: 'welcome.progress.tools', invite: 'welcome.progress.invite' }

/** A phone: 도구 연결 is walked past (recorded as put off: its sign-ins do not come back to the phone app yet). */
export const PHONE_QUERY = '(max-width: 767.98px)'
const phoneNow = () => typeof window !== 'undefined' && window.matchMedia?.(PHONE_QUERY).matches === true

/** What a phone's address can name (`?step=`): a step it shows, or the end screen. */
const SCREENS: readonly Screen[] = ['ai', ...WELCOME_COUNTED, 'done']
/** The step a phone's address names, or null (none, or one a phone does not show: 도구 연결). */
export function phoneScreen(search: string): Screen | null {
  const v = new URLSearchParams(search).get('step')
  const s = (SCREENS as readonly string[]).includes(v ?? '') ? (v as Screen) : null
  return s && (s === 'ai' || s === 'done' || offeredHere(s, false)) ? s : null
}
/** A phone's address of a step: each step is a history entry of its own. */
export const stepAddress = (s: Screen) => `/welcome?step=${s}`
/** The steps a phone shows from the first one up to `s`, `s` last (the AI step alone: it is a gate, never gone back to). */
export function stepsUpTo(s: WelcomeStep): WelcomeStep[] {
  const out = [s]
  for (let p = prevStep(s, false); p; p = prevStep(p, false)) out.unshift(p)
  return out
}
/** The pages a token or a sign-in left under the steps: never gone back to from them. */
const SIGN_IN_PAGE = /^\/(setup|login|password|join|invite|reset-password)(\/|$)/

/** At most this many intro files on 회사 소개 ("소개 자료가 있으면 같이 넣기"): a company intro or a deck is enough, and each
 * goes up on its own (the server takes as many: WELCOME_BRAND_FILES_MAX). */
export const WELCOME_FILES_MAX = WELCOME_BRAND_FILES_MAX

function WelcomeSteps() {
  const t = useT()
  const locale = useLocale()
  const navigate = useNavigate()
  // the goal card's [팀원 초대] while the steps are unfinished (GoalCard.tsx INVITE_STEP_STATE), or the team menu's or
  // ⌘K's "팀원 초대" (TeamMenu.tsx): the invite step itself, not where the steps would resume (it needs no AI)
  const location = useLocation()
  const askedInvite = (location.state as { step?: unknown } | null)?.step === 'invite'
  // back from a page a step linked to (components/onboarding/SetupReturn.tsx): that step again, as it was (the team files
  // step keeps its result), even when it was recorded done meanwhile; the AI step resumes by itself (resumeStep)
  const returnedTo = setupReturnStep(location.state)
  const askedBack = returnedTo && returnedTo !== 'ai' ? returnedTo : null
  const me = useMeStrict()
  // the steps were on screen in this tab: a landing on Home does not bring the owner back this session (lib/welcome.ts)
  useEffect(() => { markStepsSeen(me.user.id) }, [me.user.id])
  const progress = useWelcome((s) => s.progress)
  // no AI that answers the owner: the AI step comes first (회사 소개 needs AI)
  const ai = useAiAccess()
  const aiReady = !ai.loaded || ai.usable
  const [step, setStep] = useState<Screen | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [loadError, setLoadError] = useState<unknown>(null)
  // 회사 소개's brand materials did not go in (the profile is saved): one note on 내 스킬, once
  const [brandNote, setBrandNote] = useState(false)
  // the AI step was put off and 회사 소개 with it (laterAi): one line on the step it lands on says why (launch QA w12)
  const [aiLaterNote, setAiLaterNote] = useState(false)
  // "나중에 하기" on the AI step asks once more (owner 12-13: "한번 더 경고 창을 띄워"): what goes on when it is skipped
  const [askSkipAi, setAskSkipAi] = useState<(() => void) | null>(null)
  // AI connected meanwhile (another tab, the dialog's own way): the question is over, nothing left to skip
  useEffect(() => { if (ai.usable) setAskSkipAi(null) }, [ai.usable])
  const region = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const computer = !useMediaQuery(PHONE_QUERY)
  // a step put off and opened again from the end screen: once it is answered, back to the end screen (which lists what
  // is still put off), not Home (QA TC-206)
  const fromDone = useRef(false)
  // the owner went back (← 이전, a phone's ‹): 다음 walks forward one step at a time from there, as the stepper shows
  // them, until the end screen
  const walkedBack = useRef(false)

  // the address as the router has it now (read after awaits)
  const where = useRef(location)
  where.current = location
  /** The step a phone's address names now (null on a computer). */
  const atNow = () => (phoneNow() ? phoneScreen(where.current.search) : null)
  // the step the arrival's entries are being written up to (the ones under it are not shown on the way), and the steps
  // being left for good (their entries go: nothing of theirs is shown on the way)
  const settling = useRef<Screen | null>(null)
  const leaving = useRef(false)
  // the steps were finished when they opened (a put-off step asked back by the setup row): ending it says nothing new
  const finishedBefore = useRef(false)
  // the steps this device does not offer that were put off while the setup was unfinished (a phone's walk past 도구
  // 연결: phoneSkips, now or in an earlier visit): the end screen says "컴퓨터에서 할 수 있어요" for them even when the
  // finishing save came back with one done (the server settles a put-off 도구 연결 done once any connection works:
  // welcome.ts settlePutOff); one really done (on a computer, before) keeps its ✓
  const putOffHere = useRef(new Set<WelcomeStep>())
  // every save (or read): the row as it was before it, unfinished, so not settled yet
  useEffect(() => useWelcome.subscribe((now, before) => {
    const p = before.progress
    if (!p || p.finishedAt || now.progress === p) return
    for (const id of WELCOME_COUNTED) if (!offeredHere(id, !phoneNow()) && p.steps[id] === 'skipped') putOffHere.current.add(id)
  }), [])

  /** Show a step: on a phone also its own history entry (a push). A step already under this one in the history is gone
   * back to instead (lib/screenHistory.ts). */
  const show = (s: Screen, replace = false) => {
    setStep(s)
    if (phoneNow()) navigate(stepAddress(s), { replace })
  }
  /** A phone: the entry on show becomes the steps a phone shows up to `s`, `s` last (`only`: `s` alone), so ‹, the
   * swipe and Android's Back walk them; `homeUnder`: Home first, under them. */
  const writeSteps = (s: WelcomeStep, o: { only?: boolean; homeUnder?: boolean } = {}) => {
    const [first, ...rest] = o.only ? [s] : stepsUpTo(s)
    settling.current = s
    if (o.homeUnder) {
      navigate('/', { replace: true })
      navigate(stepAddress(first!))
    } else navigate(stepAddress(first!), { replace: true })
    for (const x of rest) navigate(stepAddress(x))
  }
  /** A phone's steps on top of its stack (lib/screenHistory.ts `scr`): the trail and where the steps start in it (the
   * entry before is where they were opened from). */
  const stepsInTrail = () => {
    const trail = (window.history.state as { scr?: Scr } | null)?.scr?.trail ?? []
    let first = trail.length
    while (first > 0 && parsePath(trail[first - 1]!.p).pathname === '/welcome') first--
    return { trail, first }
  }
  /** 나중에 (a phone's bar, the AI step's): out of the steps, recording nothing. On a phone back to where they were opened
   * from (the entry under the steps), else Home; the setup row and Home's row lead back. */
  const leave = () => {
    if (!phoneNow()) return navigate('/')
    const { trail, first } = stepsInTrail()
    const from = trail[first - 1]
    navigate(from && !SIGN_IN_PAGE.test(from.p) ? from.p : '/')
  }
  /** The steps are over (finished, or the end screen's 홈으로 or its skill): `to`. On a phone the steps' entries go, so
   * Back from there goes to where they were opened from, never through the steps (which would show and record them
   * again): back to that page when `to` is it, else back to the first step's entry and `to` in its place. */
  const exit = (to: string, state?: unknown) => {
    if (!phoneNow()) return navigate(to, { state })
    const { trail, first } = stepsInTrail()
    const from = trail[first - 1]
    if (from && sameScreen(from.p, to)) return navigate(to, { state })
    leaving.current = true
    const top = trail[first]
    if (top) navigate(top.p)
    navigate(to, { replace: true, state })
  }

  const open = async () => {
    setLoadError(null)
    // a phone's address naming a step (a reload, Back or Forward into the steps, an address opened from outside)
    const named = phoneNow() ? phoneScreen(where.current.search) : null
    try {
      const w = useWelcome.getState()
      let p = await w.loadRecent()
      finishedBefore.current = !!p?.finishedAt
      // the first visit starts the progress, with the setup link's website (the profile step on any device)
      const site = setupSite()
      if (!p || (site && !p.site)) p = await w.update(site ? { site } : {})
      await useAiAccess.getState().loadRecent()
      // the AI step was shown before and AI answers now (connected from Home, Admin or another tab): done. Only an
      // answered read: a failed one reads as usable so nothing warns, and must not record the step done
      if (useAiAccess.getState().usable && useAiAccess.getState().answered && p.steps.ai === 'skipped') p = await w.update({ step: { id: 'ai', state: 'done' } })
      const here = !window.matchMedia?.(PHONE_QUERY).matches
      // where the steps resume, decided before a phone's walk past 도구 연결 is recorded: that record can finish the setup,
      // and the step the owner came back for (an invite put off, say) still opens then
      const s = askedInvite && !p.finishedAt ? 'invite'
        : askedBack && (!p.finishedAt || putOffSteps(p, useAiAccess.getState().usable, here).includes(askedBack)) && offeredHere(askedBack, here) && !(needsAi(askedBack) && !useAiAccess.getState().usable) ? askedBack
          : resumeStep(p, useAiAccess.getState().usable, here)
      // a phone resuming past 도구 연결: put off there (docs/DECISIONS.md "W6"), so the setup can end on the phone
      for (const id of phoneSkips(p, null, here)) {
        putOffHere.current.add(id)
        p = await w.update({ step: { id, state: 'skipped' } })
      }
      // gone elsewhere meanwhile: nothing to open
      if (where.current.pathname !== '/welcome') return
      // nothing left here (finished, or what is left waits for a computer): Home, whatever step the address names (a
      // reload of the end screen after finishing goes Home, as a computer does). An owner who finished the setup and
      // opened /welcome themselves gets their own welcome card again rather than nothing being said (QA 12-02 #75);
      // never on a redirect or while steps wait for a computer
      if (!s) {
        if (p.finishedAt && directVisit(where.current.key)) void useMemberWelcome.getState().again()
        return void navigate('/', { replace: true })
      }
      if (named && !here) return setStep(named)
      setStep(s)
      // the way back's ask is used: a reload of this entry later resumes as usual
      if (here && askedBack) navigate('/welcome', { replace: true, state: null })
      if (here) return
      // a phone arriving without a step: the steps before this one go under it (not under the invite asked for by itself:
      // the goal card's [팀원 초대], Back goes back there); with nothing of the app's under the steps (a landing, right
      // after /setup) Home goes under the first
      writeSteps(s, { only: askedInvite, homeUnder: !stackNow()?.below })
    } catch (e) {
      setLoadError(e)
    }
  }
  useEffect(() => { void open() }, []) // once, on arrival
  // asked again while the steps are on screen (the team menu on this page): a new entry, the same page; go to the
  // invite step (the steps are unfinished, or the ask would have opened the invite dialog instead)
  const arrival = useRef(location.key)
  useEffect(() => {
    if (location.key !== arrival.current && askedInvite && step && step !== 'done') show('invite', true)
  }, [location.key]) // eslint-disable-line react-hooks/exhaustive-deps
  // a phone: Back, Forward or ‹ moved to another step's entry; the step its address names shows (the arrival decides
  // the first one)
  const urlStep = computer ? null : phoneScreen(location.search)
  useEffect(() => {
    if (leaving.current) return
    if (settling.current) {
      if (urlStep === settling.current) settling.current = null
      return
    }
    if (!urlStep || step === null || urlStep === step) return
    setError(null)
    setBrandNote(false)
    fromDone.current = false
    // ‹, the swipe or Android's Back to an earlier step: 다음 walks forward from there one step at a time
    if (SCREENS.indexOf(urlStep) < SCREENS.indexOf(step)) walkedBack.current = true
    setStep(urlStep)
  }, [urlStep]) // eslint-disable-line react-hooks/exhaustive-deps

  // a new step (not the first): its region takes the focus, so keyboard and screen-reader users hear where they are
  const first = useRef(true)
  useEffect(() => {
    if (!step) return
    if (first.current) { first.current = false; return }
    // a phone's step is a screen of its own: it starts at the top
    if (!computer && scroller.current) scroller.current.scrollTop = 0
    region.current?.focus()
  }, [step]) // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    setError(null)
    try { await fn() } catch (e) { setError(errorText(e, locale, t('error.network'))) } finally { setBusy(false) }
  }
  /** Where 다음 on `from` goes, and what its label names (one rule for both): back to the end screen when the step was
   * opened from there; after ← 이전 the step right after it (stepAfter: the steps the stepper and 이전 show); else the
   * next open step; with none, the end screen the first time, else null (Home). */
  const whereNext = (p: WelcomeProgress, from: WelcomeStep): Screen | null => {
    if (fromDone.current) return 'done'
    const n = walkedBack.current ? stepAfter(from, computer) : nextStep(p, from, computer)
    return n ?? (p.doneShownAt ? null : 'done')
  }
  /** on to the next open step; none left after this one: the end screen the first time, else Home ("설정을 마쳤어요"
   * when that finished the setup: 내 스킬 done on a computer after the phone's end screen). A phone walks past 도구
   * 연결 and records it as put off (docs/DECISIONS.md "W6"). False when a phone went to another step while this one was
   * saved (Back meanwhile): it stays there, and the next step is not pushed over it. */
  const go = async (p: WelcomeProgress, from: WelcomeStep): Promise<boolean> => {
    for (const id of phoneSkips(p, from, computer)) {
      putOffHere.current.add(id)
      p = await useWelcome.getState().update({ step: { id, state: 'skipped' } })
    }
    const at = atNow()
    if (at && at !== from) { fromDone.current = false; return false }
    setBrandNote(false)
    setAiLaterNote(false)
    const n = whereNext(p, from)
    fromDone.current = false
    // the end screen or Home: the walk back is over
    if (n === 'done' || n === null) walkedBack.current = false
    if (n) { show(n); return true }
    if (p.finishedAt && !finishedBefore.current) toast({ level: 'success', text: t('welcome.finished') })
    exit('/')
    return true
  }
  const mark = (id: WelcomeStep, state: WelcomeStepState) => run(async () => void (await go(await useWelcome.getState().update({ step: { id, state } }), id)))
  /** AI answers now (connected in the dialog or in another tab): recorded once, so the progress
   * keeps the step, then where the steps resume with AI (an open step, else a counted step that was put off: the one
   * the owner came back for), the end when nothing is left */
  const aiConnected = () => run(async () => {
    const p = await useWelcome.getState().update({ step: { id: 'ai', state: 'done' } })
    const s = resumeStep(p, true, computer)
    // a phone went elsewhere meanwhile: it stays there
    const at = atNow()
    if (at && at !== 'ai') return
    if (!s) return void (await go(p, 'ai'))
    setStep(s)
    // the AI step is over: on a phone its entry becomes the steps up to the one it held back (‹ walks them, as on arrival)
    if (phoneNow()) writeSteps(s)
  })
  useEffect(() => {
    // only an answered read (a failed one reads as usable): never "connected" after coming back on a failed check
    if (!ai.loaded || !ai.usable || !ai.answered || busy) return
    if (step === 'ai') void aiConnected()
    // AI back while the AI screen stood in for 회사 소개: that step shows again, the bar's AI step is done
    else if (progress?.steps.ai === 'skipped') void useWelcome.getState().update({ step: { id: 'ai', state: 'done' } }).catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, ai.loaded, ai.usable, ai.answered])
  // the AI step on screen: recorded once as needed, so the progress keeps it (1/5) after AI is connected anywhere
  const needAi = !!progress && (progress.steps.ai ?? null) === null && ai.loaded && !ai.usable && step !== null && step !== 'done' && (step === 'ai' || needsAi(step))
  useEffect(() => {
    if (needAi) void useWelcome.getState().update({ step: { id: 'ai', state: 'skipped' } }).catch(() => {})
  }, [needAi])
  /** Leaving 회사 소개 (saved, its brand materials placed or not: `brandFailed`; or put off): every team's start (the
   * team's group and folders, no skill), once; then the next step. Brand materials that did not go in are said once on
   * 내 스킬 (they are tried again at the next 고치기 save and the next install of a skill that reads them). */
  const leaveProfile = (state: WelcomeStepState, brandFailed = false) => run(async () => {
    const w = useWelcome.getState()
    // a failure here does not hold the owner on this step: 팀 파일 tries again quietly, and offers 전사 공유 meanwhile
    if (wantsTeam(w.progress)) await w.setupTeam().catch(() => null)
    if (await go(await w.update({ step: { id: 'profile', state } }), 'profile')) setBrandNote(brandFailed)
  })

  /** The AI step's "나중에 하기" (launch walk, P6): only what needs AI is put off (회사 소개, its website reading), and the
   * steps go on to the next one that works without it (내 스킬, 팀 파일, 도구 연결, 팀원 초대); none left: Home. Before,
   * it left the whole setup. */
  const laterAi = () => run(async () => {
    const w = useWelcome.getState()
    let p = w.progress
    if (p && (p.steps.profile ?? null) === null) p = await w.update({ step: { id: 'profile', state: 'skipped' } })
    // the step it lands on says once that 회사 소개 waits for AI (not something the owner chose to put off)
    // a phone's AI step has its own address (?step=ai): go on from there, so the move is not taken for a Back meanwhile
    if (p) { if (await go(p, atNow() === 'ai' ? 'ai' : 'profile')) setAiLaterNote(true) }
    else leave()
  })

  // a phone's own bar over the steps (computers: none): ‹ · the step · 나중에
  const bar = (title: string, later: boolean, onLater: () => void = leave) => (computer ? undefined : <WelcomeBar title={title} onLater={later ? onLater : undefined} />)
  if (loadError)
    return (
      <Page bar={bar(t('welcome.eyebrow'), true)} scroller={scroller}>
        <ErrorNote onRetry={() => void open()}>{errorText(loadError, locale, t('error.network'))}</ErrorNote>
      </Page>
    )
  if (!step || !progress)
    return (
      <Page bar={bar(t('welcome.eyebrow'), true)} scroller={scroller}>
        <Skeleton lines={5} />
      </Page>
    )
  // AI went away after the steps started (a key removed): the AI step holds back 회사 소개
  const gate = step === 'ai' || (!aiReady && step !== 'done' && needsAi(step))
  // a computer's "← 이전" (a phone's is the bar's ‹, the history's own Back)
  const back = gate || step === 'done' || !computer ? null : prevStep(step, computer)
  // the step 다음 opens, by name (the end screen or Home: plain "다음")
  const nextLabel = (from: WelcomeStep) => {
    const n = whereNext(progress, from)
    return t(n === 'files' ? 'welcome.next.files' : n === 'tools' ? 'welcome.next.tools' : n === 'invite' ? 'welcome.next.invite' : 'welcome.next.step')
  }
  const at = step === 'done' ? null : progressAt(progress, gate ? 'ai' : step, aiReady, computer)
  return (
    <Page bar={bar(at ? t('welcome.progress.bar', { n: at.n, total: at.total, label: t(STEP_LABEL[at.step]!) }) : t('welcome.eyebrow'), step !== 'done', gate ? () => setAskSkipAi(() => laterAi) : leave)} scroller={scroller}>
      {/* a phone's bar says where the steps are: the heading stays for screen readers */}
      <h1 className="text-xs font-medium tracking-wide text-accent-text max-md:sr-only">{t('welcome.eyebrow')}</h1>
      {step !== 'done' && <Progress progress={progress} step={gate ? 'ai' : step} aiReady={aiReady} computer={computer} />}
      {back && (
        <div className="mt-5 -ml-2.5">
          <Button size="sm" variant="ghost" onClick={() => { setError(null); setBrandNote(false); setAiLaterNote(false); walkedBack.current = true; setStep(back) }} disabled={busy} data-testid="welcome-back">
            <ArrowLeft size={14} aria-hidden /> {t('welcome.back')}
          </Button>
        </div>
      )}
      <div ref={region} tabIndex={-1} className={back ? 'mt-2 outline-none' : 'mt-8 outline-none max-md:mt-6'} data-step={gate ? 'ai' : step}>
        {aiLaterNote && !gate && step !== 'done' && <p className="mb-4 text-sm text-muted" role="status" data-testid="welcome-ai-later-note">{t('welcome.aiLater.note')}</p>}
        {gate && <AiStep busy={busy} onLater={computer ? () => setAskSkipAi(() => laterAi) : undefined} />}
        {!gate && step === 'profile' && <ProfileWizardStep progress={progress} busy={busy} onContinue={(brandFailed) => void leaveProfile('done', brandFailed)} onSkip={() => void leaveProfile('skipped')} />}
        {!gate && step === 'skills' && (
          <SkillsStep nextLabel={nextLabel('skills')} busy={busy}
            onNext={() => void mark('skills', 'done')} onSkip={() => void mark('skills', 'skipped')}
            // the brand materials did not go in: said once, under the step's heading (FLOW-v6 §1A)
            note={brandNote ? <p className="text-label text-warn" role="status" data-testid="welcome-brand-failed">{t('welcome.brand.failed')}</p> : undefined} />
        )}
        {!gate && step === 'files' && <TeamFilesStep progress={progress} busy={busy} nextLabel={nextLabel('files')} onDone={(n) => void mark('files', n > 0 ? 'done' : 'skipped')} onSkip={() => void mark('files', 'skipped')} />}
        {!gate && step === 'tools' && <ToolsStep busy={busy} done={progress.steps.tools === 'done'} nextLabel={nextLabel('tools')} onDone={() => void mark('tools', 'done')} onSkip={() => void mark('tools', 'skipped')} />}
        {!gate && step === 'invite' && <InviteWizardStep progress={progress} onDone={() => void mark('invite', 'done')} onSkip={() => void mark('invite', 'skipped')} onStep={(s) => { setError(null); show(s) }} />}
        {step === 'done' && <DoneStep progress={progress} aiReady={aiReady} computer={computer} putOffHere={putOffHere.current} onStep={(s) => { fromDone.current = true; setError(null); show(s) }} onExit={exit} />}
      </div>
      {error && <div className="mt-4"><ErrorNote>{error}</ErrorNote></div>}
      <SkipAiDialog open={!!askSkipAi && gate} onConnect={() => setAskSkipAi(null)} onSkip={() => { const then = askSkipAi; setAskSkipAi(null); then?.() }} />
    </Page>
  )
}

/** No frame around the steps: on a phone the page itself is the column, under its own bar (no tab bar there, so the
 * column keeps the home indicator's room at its end). */
function Page({ bar, scroller, children }: { bar?: ReactNode; scroller?: RefObject<HTMLDivElement | null>; children: ReactNode }) {
  return (
    <div className="flex h-full flex-col" data-testid="welcome">
      {bar}
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[640px] px-4 pt-6 pb-10 sm:px-6 sm:pt-10 max-md:pb-[calc(2.5rem+var(--safe-bottom))]">{children}</div>
      </div>
    </div>
  )
}

/**
 * A phone's bar over the steps (QA TC-271): ‹ goes back in the history, which is the step before (each step is an
 * entry), or out of the steps from the first one, named after where it goes ("‹ 회사 소개", "‹ 트리나"); the step in
 * the middle ("2/4 스킬"); 나중에 on the right leaves the steps (not on the end screen). Every button is 44 px.
 */
function WelcomeBar({ title, onLater }: { title: string; onLater?: () => void }) {
  const t = useT()
  const back = useGoBack('/')
  const name = useScreenName()
  useLocation() // drawn again for each entry: the label reads the history's entry under this one
  const below = stackNow()?.below?.p ?? null
  const under = below ? parsePath(below) : null
  const belowStep = under?.pathname === '/welcome' ? phoneScreen(under.search ?? '') : null
  const label = belowStep ? t(belowStep === 'done' ? 'welcome.eyebrow' : STEP_LABEL[belowStep]!) : below ? name(below) : null
  return (
    <PhonePageBar
      onBack={back}
      backLabel={label}
      title={title}
      titleHidden
      backTestId="welcome-bar-back"
      titleTestId="welcome-bar-title"
      className="md:hidden"
      action={onLater && (
        <button type="button" onClick={onLater} aria-label={t('welcome.leaveLabel')} className="flex h-11 items-center rounded-md px-3 text-sm font-medium text-muted transition hover:bg-hover hover:text-ink" data-testid="welcome-bar-later">
          {t('welcome.leave')}
        </button>
      )}
    />
  )
}

/** The steps the bar counts here and where `step` is among them (n of total, from 1). The AI step on screen is counted
 * even before it is recorded (gone back to 회사 소개 when AI went away). A phone counts only its own steps. */
function counting(progress: WelcomeProgress, step: WelcomeStep, aiReady: boolean, computer: boolean) {
  const list = countedSteps(progress, aiReady, computer)
  const counted = step === 'ai' && !list.includes('ai') ? ['ai' as const, ...list] : list
  return { counted, at: counted.indexOf(step) }
}
function progressAt(progress: WelcomeProgress, step: WelcomeStep, aiReady: boolean, computer: boolean): { n: number; total: number; step: WelcomeStep } | null {
  // the setup row says the same number (lib/welcome.ts setupRowWords)
  const at = stepPosition(progress, step, aiReady, computer)
  return at && { ...at, step }
}

/** "1/5 회사 소개 · 2/5 내 스킬 · 3/5 팀 파일 · 4/5 도구 연결 · 5/5 팀원 초대" ("1/6 AI 연결 · …" for an owner who needed
 * AI first): filled up to the step on screen. A phone counts the four it shows ("1/4 회사 소개 · … · 4/4 팀원 초대": 도구
 * 연결 is a computer's) and names only the step on screen, in its bar (five names do not fit 390 px); the others stay
 * for screen readers. */
function Progress({ progress, step, aiReady, computer }: { progress: WelcomeProgress; step: WelcomeStep; aiReady: boolean; computer: boolean }) {
  const t = useT()
  const { counted, at } = counting(progress, step, aiReady, computer)
  return (
    <>
      <ol className={clsx('mt-3 grid gap-2', COLS[counted.length] ?? 'grid-cols-5')} aria-label={t('welcome.progress.label')} data-testid="welcome-progress">
        {counted.map((s, i) => {
          // the AI step is recorded `skipped` once it was shown (docs/DECISIONS.md "W2"): nothing was put off, it is open
          const state = s === 'ai' && progress.steps.ai === 'skipped' ? null : (progress.steps[s] ?? null)
          // 회사 소개 put off with the AI step (no AI yet): not filled as passed, it waits for AI (launch QA w12)
          const waitsAi = waitsForAi(progress, s, aiReady)
          return (
            <li key={s} className="min-w-0" aria-current={i === at ? 'step' : undefined} data-progress-step={s} data-waits-ai={waitsAi || undefined}>
              <span aria-hidden className={clsx('block h-1.5 rounded-full', i <= at && !waitsAi ? 'bg-accent' : 'bg-hover')} />
              <span className={clsx('mt-1.5 block break-words text-xs max-sm:sr-only', i === at ? 'font-medium text-ink' : 'text-faint')}>
                {t('welcome.progress.item', { n: i + 1, total: counted.length, label: t(STEP_LABEL[s]!) })}
                {waitsAi ? <span className="sr-only"> · {t('welcome.progress.needsAi')}</span>
                  : state && <span className="sr-only"> · {t(state === 'done' ? 'common.done' : 'welcome.progress.skipped')}</span>}
              </span>
            </li>
          )
        })}
      </ol>
    </>
  )
}

/** A step that needs AI (회사 소개), put off while no AI answers: it waits for AI rather than being one the owner put
 * off (the AI step's "나중에 하기" records it so: laterAi). */
const waitsForAi = (p: WelcomeProgress, s: WelcomeStep, aiReady: boolean) => !aiReady && needsAi(s) && p.steps[s] === 'skipped'

const COLS: Record<number, string> = { 2: 'grid-cols-2', 3: 'grid-cols-3', 4: 'grid-cols-4', 5: 'grid-cols-5', 6: 'grid-cols-6' }

function StepHead({ title, desc }: { title: string; desc?: string }) {
  return (
    <div className="space-y-1">
      <h2 className="text-display font-semibold text-ink">{title}</h2>
      {desc && <p className="text-sm text-balance text-muted">{desc}</p>}
    </div>
  )
}

function Later({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  const t = useT()
  return (
    <Button variant="ghost" onClick={onClick} disabled={disabled} data-testid="welcome-later">
      {t('welcome.later')}
    </Button>
  )
}

const quietLink = 'font-medium text-ink underline decoration-line-strong underline-offset-4 hover:decoration-ink disabled:opacity-50'

/**
 * 회사 소개 (stream D's step, docs/DECISIONS.md "W6"). Without a saved profile: the website (the address typed is kept in
 * the progress as its reading starts, so leaving mid-reading and coming back finds it), its reading (a reading with a
 * one-line intro is saved as it came: autoSave), or the fallbacks; "나중에 하기" puts it off. A review there (pasted
 * text, the questions, a draft without a one-line intro) asks once: its one button is "저장하고 계속" with the files link
 * above it and the brand line under it. With a saved profile: what was understood ("이렇게 이해했어요: … · 고치기", the
 * review in a dialog, which keeps its plain 저장), the website as a link (a new tab), one quiet "소개 자료가 있으면 같이
 * 넣기" (files into the team's brand folder), the one primary "저장하고 계속" and one line under it, which says what the
 * press puts where: "저장하면 웹사이트 사진과 회사 소개 파일을 팀 브랜드 폴더에 넣어요". The press saves and puts in the
 * brand materials (POST …/welcome/brand, no AI); when they fail the profile is still saved and the steps go on, saying
 * so once on 내 스킬. A 고치기 save puts in what is missing again.
 */
/**
 * The website's icon became the team logo with this press (the team had none; docs/decisions/20261128-team-icon-from-site.md):
 * the rail shows it at once (the server's notice), and one toast says so with 되돌리기, which removes only that logo
 * (a newer one stays: "다른 로고로 이미 바뀌었어요").
 */
function siteIconToast(version: string, t: ReturnType<typeof useT>) {
  const undo = async () => {
    try {
      await api.call(API.deleteTeamIcon, { query: { version } })
      await useSession.getState().refreshMe()
      toast({ level: 'success', text: t('teamIcon.removed') })
    } catch (e) {
      toast({ level: e instanceof ApiError && e.code === 'conflict' ? 'info' : 'error', text: e instanceof ApiError && e.code === 'conflict' ? t('teamIcon.undoStale') : t('error.network') })
    }
  }
  toast({ level: 'success', text: t('teamIcon.fromSiteSet'), ms: 8000, action: { label: t('teamIcon.undo'), run: () => void undo() } })
}

function ProfileWizardStep({ progress, busy: stepBusy, onContinue, onSkip }: { progress: WelcomeProgress; busy: boolean; onContinue: (brandFailed: boolean) => void; onSkip: () => void }) {
  const t = useT()
  const [saved, setSaved] = useState<CompanyProfile | null | undefined>(undefined)
  useEffect(() => {
    let live = true
    api.call(API.getCompanyProfile).then((r) => live && setSaved(r.profile), () => live && setSaved(null))
    return () => { live = false }
  }, [])
  const files = useIntroFiles(progress)
  const [busy, setBusy] = useState(false)
  const filesRef = useRef(files.paths)
  filesRef.current = files.paths

  /** The brand materials into the team's brand folder (no AI): true when they went in. Never throws: the profile is
   * saved either way, and the server writes only what is missing when this runs again. */
  const brand = async (): Promise<boolean> => {
    try {
      const r = await api.call(API.welcomeBrand, { body: { files: filesRef.current } })
      useWelcome.setState({ loaded: true, progress: r.progress })
      if (r.teamIcon) siteIconToast(r.teamIcon.version, t)
      // the team's AI checks the icon or finds the logo meanwhile: the same toast when it lands (the steps go on)
      else if (r.teamIconPending) watchSiteRun({ onSet: (version) => { void useSession.getState().refreshMe(); siteIconToast(version, t) } })
      return true
    } catch {
      return false
    }
  }
  /** the saved state's "저장하고 계속": the brand materials, then on */
  const go = async () => {
    setBusy(true)
    try {
      onContinue(!(await brand()))
    } finally {
      setBusy(false)
    }
  }
  /** the address typed, kept in the progress as its reading starts (the step opens with it again) */
  const keepSite = (site: string) => {
    if (site !== useWelcome.getState().progress?.site) void useWelcome.getState().update({ site }).catch(() => {})
  }
  // the line right under "저장하고 계속" (the saved state's, and the review's in the steps): what the press writes, the
  // website's photos only when there is a website
  // (and, when saving also makes the website's logo the team logo, says so; once the card's preview has come and the
  // reading kept no photos, it does not promise any)
  const brandLine = (website: string, card?: BrandPreviewState) => {
    const noPhotos = !!card && card.photos.length === 0
    const key: MessageKey = !website.trim() ? 'welcome.brand.lineNoSite'
      : card?.setsTeamLogo ? (noPhotos ? 'welcome.brand.lineNoPhotosLogo' : 'welcome.brand.lineLogo')
      : noPhotos ? 'welcome.brand.lineNoSite' : 'welcome.brand.line'
    return <p className="text-label leading-5 text-muted" data-testid="welcome-brand-line">{t(key)}</p>
  }
  // the company card's logo and photos (components/onboarding/CompanyCard.tsx), read again after a save
  const me = useMeStrict()
  const [previewKey, setPreviewKey] = useState(0)
  const preview = useBrandPreview(saved ? saved.website : null, previewKey)

  if (saved === undefined) return <Skeleton lines={4} />
  if (!saved)
    return (
      <div data-testid="welcome-profile">
        <ProfileStep initial={null} initialWebsite={progress.site ?? setupSite()} onDone={setSaved} onSkip={onSkip} skipLabel={t('welcome.later')} autoSave keep onRead={keepSite}
          continueWith={{ label: t('welcome.profile.save'), note: (website: string) => brandLine(website), extra: <IntroFiles files={files} disabled={stepBusy} />, disabled: stepBusy || files.uploading, onSaved: async () => onContinue(!(await brand())) }} />
      </div>
    )
  return (
    <div className="space-y-5" data-testid="welcome-profile" data-state="saved">
      <StepHead title={t('onboarding.profile.title')} />
      <CompanyCard name={profileName(saved, me.team.name)} website={saved.website} preview={preview}>
        {/* a 고치기 save fills in what the brand folder misses again (an existing 회사 소개.md is kept) */}
        <ProfileLine profile={saved} onSaved={(p) => { setSaved(p); setPreviewKey((n) => n + 1); void brand().then(() => setPreviewKey((n) => n + 1)) }} />
      </CompanyCard>
      <IntroFiles files={files} disabled={busy || stepBusy} />
      {/* the line sits right under the button: on a computer 나중에 is beside the button and the line wraps below
          both; on a phone the button, the line, then 나중에 (CSS order, one 나중에 in the page) */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Button variant="primary" className="max-sm:w-full" busy={busy} disabled={stepBusy || files.uploading} onClick={() => void go()} data-testid="welcome-profile-continue">
          {t('welcome.profile.save')}
        </Button>
        <span className="ml-auto max-sm:order-3 max-sm:ml-0 max-sm:w-full max-sm:text-center"><Later onClick={onSkip} disabled={busy || stepBusy} /></span>
        <div className="w-full max-sm:order-2">{brandLine(saved.website, preview)}</div>
      </div>
    </div>
  )
}

/**
 * "이렇게 이해했어요: {한 줄 소개} · 고치기": what the saved company profile says, in one quiet line (the one-line intro,
 * else the first line of what the company sells; with neither: "회사 소개를 저장했어요"). 고치기 opens the full review
 * (the same step as Admin › Team settings) in a dialog; saving there changes the line.
 */
function ProfileLine({ profile, onSaved }: { profile: CompanyProfile; onSaved: (p: CompanyProfile) => void }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const line = profile.oneLine.trim() || (profile.products.split('\n').map((l) => l.trim()).find(Boolean) ?? '')
  return (
    <>
      <p className="text-sm break-words text-muted" data-testid="welcome-profile-line">
        <span data-testid="welcome-profile-understood">{line ? t('onboarding.profile.understood', { line }) : t('welcome.profile.savedPlain')}</span>
        <span aria-hidden> · </span>
        <button type="button" className={clsx(quietLink, 'touch-hit')} onClick={() => setOpen(true)} aria-haspopup="dialog" data-testid="welcome-profile-fix">
          {t('onboarding.profile.edit')}
        </button>
      </p>
      <Modal open={open} onClose={() => setOpen(false)} title={t('onboarding.profile.title')} width={640}>
        <ProfileStep initial={profile} onDone={(p) => { onSaved(p); setOpen(false) }} onSkip={() => setOpen(false)} skipLabel={t('onboarding.profile.cancel')} />
      </Modal>
    </>
  )
}

/**
 * AI 연결, only while no AI answers the owner (GET /api/me/ai-access; a managed engine or any working connection
 * skips it). One reason line, then the shared way to connect (components/onboarding/ConnectAi.tsx:
 * "API 키로 연결", "Claude 구독 연결" and "ChatGPT 구독 연결" at once, equal buttons, none recommended; the same panel
 * opens from Home's "AI 연결하기" and from "AI 연결하기" anywhere). When AI answers, the steps move
 * on by themselves (WelcomeSteps). "나중에
 * 하기" puts off this step and 회사 소개 (which needs AI) and goes on to the steps that work without it (laterAi).
 */
function AiStep({ busy, onLater }: { busy: boolean; onLater?: () => void }) {
  const t = useT()
  return (
    <div className="space-y-5" data-testid="welcome-ai">
      <StepHead title={t('welcome.ai.title')} desc={t('welcome.ai.why')} />
      <ConnectAiPanel disabled={busy} />
      {/* a phone's is the bar's 나중에 (the same: out of the steps) */}
      {onLater && <div className="flex justify-end"><Later onClick={onLater} disabled={busy} /></div>}
    </div>
  )
}

/** The AI step's "나중에 하기" (a phone's bar 닫기 on it too) asks once more: what does not work until an AI is
 * connected, and where to connect later. Its main button goes back to the step to connect; Esc, ✕ or a press outside
 * does the same. Only "그래도 건너뛰기" skips, the same on a phone as on a computer: on to the next step (laterAi). */
function SkipAiDialog({ open, onConnect, onSkip }: { open: boolean; onConnect: () => void; onSkip: () => void }) {
  const t = useT()
  return (
    <Modal open={open} onClose={onConnect} title={t('welcome.aiSkip.title')}
      footer={(
        <>
          <Button variant="ghost" onClick={onSkip} data-testid="welcome-ai-skip-anyway">{t('welcome.aiSkip.skip')}</Button>
          <Button variant="primary" onClick={onConnect} data-autofocus data-testid="welcome-ai-skip-connect">{t('welcome.aiSkip.connect')}</Button>
        </>
      )}>
      <p className="text-sm text-muted" data-testid="welcome-ai-skip">{t('welcome.aiSkip.body')}</p>
    </Modal>
  )
}

interface Picked {
  id: string
  file: File
  status: 'waiting' | 'uploading' | 'done' | 'failed'
  progress: UploadProgress | null
  /** where it went (a name already there gets a new one) */
  path: string | null
  error?: string
  /** a storage-full refusal: the plan page it names, linked for the owner and admins (StoragePlansLink.tsx) */
  plans?: string
}

/** 회사 소개's intro files (docs/DECISIONS.md "W5", "W6", "Team folder basics"): picked files go up at once into the
 * team's brand folder (shared/브랜드/, everyone in the team sees it; groups/<team>/브랜드/ on a team that started before;
 * the team's start first when it is missing), each on its own, a name
 * already there renamed; 회사 소개서, 카드뉴스 and 홍보 영상 read them, and no 회사 소개.md is written beside them. */
function useIntroFiles(progress: WelcomeProgress) {
  const t = useT()
  const locale = useLocale()
  const [items, setItemsState] = useState<Picked[]>([])
  const itemsRef = useRef(items)
  const setItems = (next: Picked[]) => { itemsRef.current = next; setItemsState(next) }
  const patch = (id: string, p: Partial<Picked>) => setItems(itemsRef.current.map((x) => (x.id === id ? { ...x, ...p } : x)))
  const [cut, setCut] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const up = async (list: Picked[]) => {
    setError(null)
    const release = markBusy('upload')
    try {
      const w = useWelcome.getState()
      let p = w.progress ?? progress
      if (wantsTeam(p)) p = (await w.setupTeam()).progress
      const brand = p.teamGroup?.brandFolder
      if (!brand) throw new Error(t('welcome.teamFiles.failed'))
      await Promise.allSettled(list.map(async (x) => {
        patch(x.id, { status: 'uploading', progress: null, error: undefined, plans: undefined })
        try {
          const r = await uploadFile(x.file, { kind: 'path', path: joinPath(brand, x.file.name), onExists: 'rename' }, { client: api, onProgress: (progress) => patch(x.id, { progress }) })
          if (r.kind !== 'path') throw new Error('unexpected upload result')
          patch(x.id, { status: 'done', path: r.entry.path, progress: null })
        } catch (e) {
          patch(x.id, { status: 'failed', progress: null, error: uploadErrorText(e, locale), plans: storagePlansUrl(e) })
        }
      }))
    } catch (e) {
      for (const x of list) patch(x.id, { status: 'failed', progress: null })
      setError(errorText(e, locale, t('error.network')))
    } finally {
      release()
    }
  }
  const pick = (list: File[]) => {
    if (!list.length) return
    const room = WELCOME_FILES_MAX - itemsRef.current.length
    setCut(list.length > room)
    const next = list.slice(0, Math.max(0, room)).map((file): Picked => ({ id: uuidv7(), file, status: 'waiting', progress: null, path: null }))
    if (!next.length) return
    setItems([...itemsRef.current, ...next])
    void up(next)
  }
  const retry = () => void up(itemsRef.current.filter((x) => x.status === 'failed'))
  return {
    items, cut, error, pick, retry,
    uploading: items.some((x) => x.status === 'waiting' || x.status === 'uploading'),
    paths: items.filter((x) => x.status === 'done' && x.path).map((x) => x.path!),
  }
}

/** "소개 자료가 있으면 같이 넣기": one quiet link (the file window; a drop works on a computer too) and what went up. */
function IntroFiles({ files, disabled }: { files: ReturnType<typeof useIntroFiles>; disabled: boolean }) {
  const t = useT()
  const input = useRef<HTMLInputElement>(null)
  // a phone: the link opens our sheet's device rows (components/DevicePick.tsx), never iOS's raw menu
  const phone = useMediaQuery(PHONE_QUERY)
  const device = useDevicePick({ onFiles: (list) => files.pick(list), testIds: 'welcome-files', filesTestId: 'welcome-files-files-input', off: disabled })
  const [over, setOver] = useState(false)
  const hasFiles = (e: DragEvent) => [...(e.dataTransfer?.types ?? [])].includes('Files')
  const drop = (e: DragEvent) => {
    if (!hasFiles(e)) return
    e.preventDefault()
    setOver(false)
    if (disabled) return
    // read now (the browser empties the lists when the event ends); a folder is a false file here: files only
    const entries = [...(e.dataTransfer.items ?? [])].map((i) => (i.kind === 'file' ? i.webkitGetAsEntry?.() : null))
    files.pick([...e.dataTransfer.files].filter((_, i) => !entries[i]?.isDirectory))
  }
  const failed = files.items.some((x) => x.status === 'failed')
  return (
    <div
      className={clsx('space-y-2 rounded-lg', over && 'ring-2 ring-accent/30 ring-offset-4 ring-offset-bg')}
      onDragOver={(e) => { if (hasFiles(e) && !disabled) { e.preventDefault(); setOver(true) } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false) }}
      onDrop={drop}
      data-testid="welcome-files"
    >
      {/* phones pick files, not folders (no webkitdirectory) */}
      <input ref={input} type="file" multiple className="hidden" onChange={(e) => { const list = [...(e.target.files ?? [])]; e.target.value = ''; files.pick(list) }} data-testid="welcome-files-input" />
      <div className="text-sm">
        {phone ? (
          <PhonePickButton pick={device} label={t('welcome.profile.files')} className={clsx(quietLink, 'inline-flex items-center gap-1.5 max-md:min-h-11')} disabled={disabled} testId="welcome-files-pick">
            <Paperclip size={14} className="shrink-0 text-faint" aria-hidden /> {t('welcome.profile.files')}
          </PhonePickButton>
        ) : (
          <button type="button" className={clsx(quietLink, 'inline-flex items-center gap-1.5 max-md:min-h-11')} disabled={disabled} onClick={() => input.current?.click()} data-testid="welcome-files-pick">
            <Paperclip size={14} className="shrink-0 text-faint" aria-hidden /> {t('welcome.profile.files')}
          </button>
        )}
      </div>
      {files.items.length > 0 && (
        <ul className="space-y-1 text-sm" aria-label={t('welcome.profile.files')} data-testid="welcome-files-list">
          {files.items.map((x) => (
            <li key={x.id} className={clsx('flex min-w-0 items-center gap-x-2 gap-y-1', x.status === 'failed' && 'flex-wrap')} data-testid="welcome-file" data-status={x.status}>
              {x.status === 'done' ? <Check size={14} className="shrink-0 text-ok" aria-hidden /> : x.status === 'failed' ? <CircleAlert size={14} className="shrink-0 text-danger" aria-hidden /> : <Loader2 size={14} className="shrink-0 animate-spin text-faint" aria-hidden />}
              <span className="min-w-0 truncate text-ink">{x.file.name}</span>
              {x.status === 'uploading' && (
                <span className="shrink-0 text-xs text-faint tabular-nums">
                  <UploadLabel progress={x.progress} busy={t('files.uploadingName', { name: x.file.name })} />
                </span>
              )}
              {x.status === 'done' && <span className="sr-only">{t('files.uploadedName', { name: x.file.name })}</span>}
              {x.status === 'failed' && <span className="min-w-0 truncate text-xs text-danger">{x.error}</span>}
              {x.status === 'failed' && <StoragePlansLink url={x.plans} className="text-xs" phoneLine />}
            </li>
          ))}
        </ul>
      )}
      {files.cut && <p className="text-label text-muted" data-testid="welcome-files-cut">{t('welcome.files.max', { n: WELCOME_FILES_MAX })}</p>}
      {(files.error || failed) && <ErrorNote onRetry={files.retry}>{files.error ?? t('welcome.teamFiles.failed')}</ErrorNote>}
    </div>
  )
}

/** The invite (stream E's step): the message names the skill everything points at (lib/welcome.ts inviteSkill: the
 * first shared skill; never the intro deck; none: no skill line), and the link carries it. The link is made as
 * the step opens, so the message and its one copy button are there at once (docs/DECISIONS.md "W2"); an open link that
 * leads elsewhere is changed to that skill (same address). A team with no skills and no documents gets one line with the
 * ways back to 내 스킬 and 팀 파일 (docs/DECISIONS.md "W6.3"). */
function InviteWizardStep({ progress, onDone, onSkip, onStep }: { progress: WelcomeProgress; onDone: () => void; onSkip: () => void; onStep: (s: 'skills' | 'files') => void }) {
  useEffect(() => {
    if (!progress.inviteShownAt) void useWelcome.getState().update({ inviteShown: true }).catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const skillPath = inviteSkill(progress)
  // "메시지에 '{skill}' 스킬이 들어가요" also for a landing skill outside the shared list: one option, so no 바꾸기
  const shared = sharedForInvite(progress) ?? (skillPath ? { landing: skillPath, options: [{ path: skillPath, title: '' }], onLanding: () => {} } : null)
  // an empty team's line (docs/DECISIONS.md "W6.3"): 스킬 넣기 / 팀 파일 넣기 open those steps; the next step after each is
  // this one again (lib/welcome.ts nextStep: the next open step)
  // with the one question whether the team talks in Trina too (TeamChatQuestion.tsx, ON by default; a skip keeps it)
  return <InviteStep skillPath={skillPath} retarget={!!skillPath} shared={shared} prepare onDone={onDone} onSkip={onSkip} steps={{ skills: () => onStep('skills'), files: () => onStep('files') }} teamChat={<TeamChatQuestion />} />
}

/** The five steps the end screen sums up, in their order (the AI step is not one of them: the primary says it). */
const SUMMED: WelcomeStep[] = ['profile', 'skills', 'files', 'tools', 'invite']

/** At most this many folders are read to count the team's files; a bigger tree shows the row without the number. */
const FACT_FOLDERS_MAX = 25

/** The files under `root` (every level), leaving out `skip` folders; null when it cannot be read whole (a page more, or
 * more than FACT_FOLDERS_MAX folders). */
async function countFiles(root: string, skip: ReadonlySet<string>): Promise<number | null> {
  let files = 0
  let reads = 0
  const queue = [root]
  while (queue.length) {
    if (++reads > FACT_FOLDERS_MAX) return null
    const r = await api.call(API.tree, { query: { path: queue.shift()! } })
    if (r.nextCursor) return null
    for (const e of r.entries) {
      if (e.type === 'file') files++
      else if (!skip.has(e.path)) queue.push(e.path)
    }
  }
  return files
}

/** One short fact per step done, read for the end screen; a fact that cannot be read is left out (the row shows
 * without it), never a count that could mislead. */
function useDoneFacts(progress: WelcomeProgress, unshown: ReadonlySet<WelcomeStep>): { facts: Partial<Record<WelcomeStep, string>>; skillsIn: number | null; settled: boolean } {
  const t = useT()
  const words = useFolderWords()
  const [facts, setFacts] = useState<Partial<Record<WelcomeStep, string>>>({})
  // how many skills the setup's step left in the team (null: not read yet)
  const [skillsIn, setSkillsIn] = useState<number | null>(null)
  // every read answered (or refused): the end screen is marked seen only then, as its reads answer the owner without a
  // step-up only until it is (server/src/onboarding/welcome-open.ts welcomeDoneWindowOpen)
  const [settled, setSettled] = useState(false)
  useEffect(() => {
    let live = true
    const reads: Promise<unknown>[] = []
    const put = (s: WelcomeStep, v: string | null) => { if (live && v) setFacts((f) => ({ ...f, [s]: v })) }
    const g = progress.teamGroup
    // a row without its fact (put off elsewhere: "컴퓨터에서 할 수 있어요") asks nothing
    const done = (s: WelcomeStep) => stepDone(progress, s) && !unshown.has(s)
    const home = g ? teamHome(g) : null
    // 회사 소개: where it was saved, as the sidebar names it ("전사 공유 › 브랜드", "Acme › 브랜드")
    if (done('profile') && g?.brandFolder && home) {
      const inside = g.brandFolder.startsWith(`${home}/`) ? g.brandFolder.slice(home.length + 1).split('/') : [g.brandFolder.slice(g.brandFolder.lastIndexOf('/') + 1)]
      put('profile', t('welcome.done.fact.profile', { place: [words.name(home, home.slice(home.lastIndexOf('/') + 1)), ...inside].join(' › ') }))
    }
    // 스킬: the setup's skills now in the team (the catalog's rows for the step) and the ones the owner shared, by name
    // ("회의록 정리 외 2개"; never a raw folder name). None: the row reads as put off, with 지금 하기 (QA: a ✓ with
    // nothing ticked or installed)
    const shared = (progress.shared?.skills ?? []).map((x) => skillLabel({ name: skillNameOf(x.path), title: x.title }))
    if (done('skills')) {
      reads.push(api.call(API.listSkillPacks).then((c) => setupRows(c.skills).filter((r) => r.inTeam).map((r) => r.title), () => null).then((inTeam) => {
        if (!live) return
        // the catalog not read: what the progress says (a ✓ without a fact, as before, when it names nothing)
        const names = [...new Set([...(inTeam ?? []), ...shared])]
        setSkillsIn(inTeam === null && !names.length ? -1 : names.length)
        if (names.length) put('skills', names.length > 1 ? t('welcome.done.fact.skillsMore', { names: names[0]!, n: names.length - 1 }) : names[0]!)
      }))
    }
    // 팀 파일: the files in the team's home (teamHome: shared/ since "Team folder basics"), every level, without its
    // notes and brand folders (the setup's own)
    if (done('files') && g && home) {
      reads.push(countFiles(home, new Set([g.notesFolder, g.brandFolder].filter((x): x is string => !!x)))
        .then((n) => put('files', n ? t('welcome.done.fact.files', { files: n }) : null), () => {}))
    }
    // 팀이 쓸 도구: the team's connections that work (Slack and the shared Google accounts too), and the tools everyone
    // is asked to connect
    if (done('tools')) {
      reads.push(Promise.all([
        // only what works now, as Connectors' rows say it: never one that needs a sign-in, a check or the desktop app
        api.call(API.listTeamIntegrations).then((r) => r.items.filter((i) => i.scope === 'team' && connectionRowStatus(i) === 'connected').map((i) => i.name), () => null),
        api.call(SLACK.slackAdmin).then((x) => (x.state === 'connected' && slackView(x).row === 'on' ? ['Slack'] : []), () => []),
        api.call(API.driveAdminStatus).then((d) => (d.sharesOn ? [builtInName('google-drive')] : []), () => []),
        api.call(API.googleAppsAdminStatus).then((r) => r.apps.filter((a) => a.team?.status === 'connected').map((a) => builtInName(a.id)), () => []),
        api.call(API.settings).then((r) => (r.recommendedTools ?? []).map(toolName), () => null),
      ]).then(([team, slack, drive, gapps, rec]) => {
        const on = [...(team ?? []), ...slack, ...drive, ...gapps]
        const parts = [on.length ? t('welcome.done.fact.toolsTeam', { names: on.join(', ') }) : null, rec?.length ? t('welcome.done.fact.toolsRecommended', { names: rec.join(', ') }) : null].filter(Boolean)
        put('tools', parts.length ? parts.join(' · ') : null)
      }))
    }
    // 팀원 초대: the team link (what the step makes), and how many came in with it
    if (done('invite')) {
      reads.push(api.call(API.getTeamLink).then((r) => put('invite', !r.link ? null : r.link.uses > 0 ? `${t('welcome.done.fact.teamLink')} · ${t('welcome.done.fact.joined', { n: r.link.uses })}` : t('welcome.done.fact.teamLink')), () => {}))
    }
    void Promise.allSettled(reads).then(() => { if (live) setSettled(true) })
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return { facts, skillsIn, settled }
}

/** a recommended tool's name (Google Drive, Gmail …, a listed service), else its id */
const toolName = (id: string) => APP_CONNECTORS.find((a) => a.id === id)?.name ?? CONNECTORS.find((c) => c.id === id)?.name ?? id

/**
 * 준비 끝났어요 (docs/decisions/20261120-team-vs-personal-onboarding.md), once (`doneShownAt`): what the team setup did,
 * one row per step: ✓ and a short fact (where the company intro went, the skills, the team files, the team's tools,
 * the invites), or "나중에 하기로 했어요" with 지금 하기 (the step opens here and, answered, comes back to this screen;
 * still counted as answered, as W6 decided). Then the line on what comes next (each person's own settings: their tools,
 * photo, apps) and one primary: "내 설정 시작" (Home, where the personal settings card is), or "AI 연결하기" while no AI
 * answers, with "홈으로" as a quiet link.
 */
function DoneStep({ progress, aiReady, computer, putOffHere, onStep, onExit }: { progress: WelcomeProgress; aiReady: boolean; computer: boolean; putOffHere: ReadonlySet<WelcomeStep>; onStep: (s: WelcomeStep) => void; onExit: (to: string, state?: unknown) => void }) {
  const t = useT()
  // a step this device does not do (a phone walks past 팀이 쓸 도구) and did not get done: put off now, or put off here
  // before the finishing save came back with it done (welcome.ts settlePutOff: any working connection, made before the
  // setup). Done for real (on a computer, before): its ✓ and fact.
  const elsewhereOf = (s: WelcomeStep) => !offeredHere(s, computer) && (!stepDone(progress, s) || putOffHere.has(s))
  const { facts, skillsIn, settled } = useDoneFacts(progress, new Set(SUMMED.filter(elsewhereOf)))
  const marked = useRef(false)
  useEffect(() => {
    if (!settled || marked.current) return
    marked.current = true
    if (!progress.doneShownAt) void useWelcome.getState().update({ doneShown: true }).catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settled])
  // 지금 하기 after the setup is finished: its steps change team settings, so a sign-in that has not confirmed it's them
  // does that first (in a dialog, Cancel to stay here), then the step opens (QA 2026-12-05: a refusal there was a dead end)
  const me = useMe()
  const openStep = (s: WelcomeStep) => (stepUpPending(me) ? openStepUp('welcome', () => onStep(s)) : onStep(s))
  // out of the steps (on a phone their entries go: Back from where this leads never walks them again)
  const home = () => onExit('/')
  // "준비 끝났어요" only when every row is done and AI answers; anything left: "거의 다 됐어요" and where the rest is (launch
  // QA w16: the title said all set over four put-off rows). A row still being checked counts as done meanwhile.
  const left = !aiReady || SUMMED.some((s) => elsewhereOf(s) || !stepDone(progress, s) || (s === 'skills' && skillsIn === 0))
  return (
    <div className="space-y-6" data-testid="welcome-done" data-left={left || undefined}>
      <StepHead title={t(left ? 'welcome.done.titleLeft' : 'welcome.done.title')} desc={left ? t('welcome.done.leftDesc') : undefined} />
      <ul className="divide-y divide-line rounded-xl border border-line" data-testid="welcome-done-summary">
        {SUMMED.map((s) => {
          // "컴퓨터에서 할 수 있어요", never "나중에 하기로 했어요", and never a ✓ the setup did not earn (QA: a phone's 4
          // steps ended on "✓ 팀 도구" from a Slack connected before)
          const elsewhere = elsewhereOf(s)
          // 스킬 done with no skill in the team from it: put off, as it reads (QA: a ✓ with nothing ticked or installed);
          // while that is read the row shows no mark yet
          const checking = s === 'skills' && !elsewhere && stepDone(progress, s) && skillsIn === null
          const later = elsewhere || !stepDone(progress, s) || (s === 'skills' && skillsIn === 0)
          // 회사 소개 waiting for AI: "AI를 연결하면 할 수 있어요", and no 지금 하기 (the page's button connects AI)
          const waitsAi = !elsewhere && waitsForAi(progress, s, aiReady)
          return (
            <li key={s} className="flex items-center gap-3 px-4 py-2.5 text-sm" data-testid="welcome-done-row" data-step={s} data-state={elsewhere ? 'elsewhere' : waitsAi ? 'needs-ai' : later ? 'later' : checking ? 'checking' : 'done'}>
              {checking ? <span aria-hidden className="size-4 shrink-0" /> : later ? <span aria-hidden className="size-4 shrink-0 rounded-full border border-line-strong" /> : <Check size={16} className="shrink-0 text-ok" aria-hidden />}
              <span className="min-w-0 flex-1">
                <span className="font-medium text-ink">{t(STEP_LABEL[s]!)}</span>
                {later ? <span className="text-muted"> · {t(elsewhere ? 'welcome.done.onComputer' : waitsAi ? 'welcome.done.needsAiRow' : 'welcome.done.laterRow')}</span>
                  : facts[s] ? <span className="text-muted" data-testid="welcome-done-fact"> · {facts[s]}</span> : null}
              </span>
              {later && !elsewhere && !waitsAi && <Button size="sm" onClick={() => openStep(s)} data-testid="welcome-done-later-open">{t('welcome.done.laterOpen')}</Button>}
            </li>
          )
        })}
      </ul>
      <p className="text-sm text-muted" data-testid="welcome-done-next">{t('welcome.done.next')}</p>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        {aiReady ? (
          <Button variant="primary" className="max-sm:w-full" onClick={home} data-testid="welcome-done-home">{t('welcome.done.start')}</Button>
        ) : (
          <>
            <ConnectAiButton size="md" panel data-testid="welcome-done-ai" />
            <button type="button" className={clsx(quietLink, 'text-sm max-sm:w-full max-md:min-h-11')} onClick={home} data-testid="welcome-done-home">{t('welcome.done.home')}</button>
          </>
        )}
      </div>
    </div>
  )
}
