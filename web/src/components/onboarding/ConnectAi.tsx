// "AI 연결" wherever no AI answers (docs/DECISIONS.md "W2 — AI connection first"): one way in, the same everywhere.
// The welcome step shows ConnectAiPanel: the ways at once, equal buttons, "API 키로 연결" first, then "Claude 구독 연결"
// and "ChatGPT 구독 연결". None is recommended or picked for the person (docs/decisions/20261207-no-ai-connection-default.md;
// sharing one subscription with the team stays the owner's opt-in, docs/decisions/20261206-api-key-first-default.md).
// Home shows one quiet line under the greeting instead (NoAiCard, QA TC-5447): one "AI 연결하기" button opening the
// same equal ways.
// The line above the composer and a failed answer show ConnectAiButton ("AI 연결하기"; a member's "내 AI 연결하기"): one
// button where there is room for one line, opening the dialog on its list of ways (the API key first).
// The setup row and the end screen of the welcome steps (`panel`) open a dialog titled "AI 연결" with the same three
// ways as the welcome step (the walk of PR #100: the row said "AI 연결하기" and opened "계정 추가" on Claude alone).
// Each opens Admin › AI connections' own AddCredential dialog in its simple form (the whole team, named after the kind,
// the provider's terms in one line; no password). No connection
// logic here. When the dialog is done, GET /api/me/ai-access is asked again: every "no AI" place reads that store, so
// they all move on together; a connection saved that cannot answer yet says so.
import clsx from 'clsx'
import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react'
import type { CredentialKind } from '@mycel/shared/api'
import { api, API, errorText } from '../../lib/api'
import { isStepUpRefusal } from '../../lib/stepUpRefusal'
import { confirmSharedSubscriptions } from '../../lib/sharedSubscriptions'
import { useLocale, useT, type MessageKey } from '../../i18n'
import { useAiAccess } from '../../store/aiAccess'
import { toast } from '../../store/ui'
import { useMe } from '../../store/session'
import { HelpTip } from '../HelpTip'
import { Button, ErrorNote, Modal, Skeleton } from '../ui'

// the dialog comes with Admin's page: loaded when it is first opened, not with Home
const AddCredential = lazy(() => import('../../pages/admin/Credentials').then((m) => ({ default: m.AddCredential })))

interface Ways { allowedKinds: CredentialKind[]; gateway: { label: string } | null | undefined; sharedSubscriptions: boolean }

/** what the dialog offers: the team's ways (Admin › AI connections), or one's own (Settings › AI connections) */
async function waysOf(personal: boolean): Promise<Ways> {
  if (personal) {
    const r = await api.call(API.myCredentials)
    return { allowedKinds: r.allowedKinds, gateway: r.anthropicGateway, sharedSubscriptions: false }
  }
  // the team's ways come with the person's AI access (no admin read, so the Welcome's AI step never asks for the
  // step-up); an older server without them: Admin's list
  const a = await api.call(API.getAiAccess)
  if (a.teamWays) return { allowedKinds: a.teamWays.allowedKinds, gateway: a.teamWays.anthropicGateway, sharedSubscriptions: a.teamWays.sharedSubscriptions }
  const r = await api.call(API.listCredentials)
  return { allowedKinds: r.allowedKinds, gateway: r.anthropicGateway, sharedSubscriptions: r.sharedSubscriptions }
}

/** After the dialog: does AI answer now? (a key the provider could not check yet counts: it is tried at the first
 * question) */
async function answersNow(): Promise<boolean> {
  await useAiAccess.getState().load(true)
  return useAiAccess.getState().usable
}

/** The simple dialog: one way chosen (`kind`), the key ways (`onlyKinds`), or every way. */
function Dialog({ ways, personal, kind, onlyKinds, onClose, onDone }: { ways: Ways; personal: boolean; kind?: CredentialKind; onlyKinds?: CredentialKind[]; onClose: () => void; onDone: () => void }) {
  return (
    <Suspense fallback={null}>
      <AddCredential simple personal={personal} allowedKinds={ways.allowedKinds} gateway={ways.gateway ?? undefined} sharedSubscriptions={ways.sharedSubscriptions}
        groups={[]} users={[]} initialKind={kind} onlyKinds={onlyKinds} onClose={onClose} onDone={onDone} />
    </Suspense>
  )
}

/** The ways ConnectAiPanel offers, in order: each opens the dialog on its kind, or on the API keys the team allows. */
type Way = { id: 'claude' | 'chatgpt' | 'keys'; label: MessageKey; kind?: CredentialKind; onlyKinds?: CredentialKind[] }
const KEY_KINDS: CredentialKind[] = ['anthropic-api-key', 'openai-api-key']

/** The API key first (listed first, not recommended: docs/decisions/20261207-no-ai-connection-default.md), while the team allows
 * either key. Then the subscriptions the deployment allows: while the team shares subscriptions, or for the owner, who
 * may turn sharing on from here (`canOptIn`: the terms warning first, as in Admin › Team settings). An admin sees no
 * subscription while sharing is off (the dialog would refuse it; the switch is the owner's). */
function waysShown(w: Ways, canOptIn: boolean): Way[] {
  const shown: Way[] = []
  const keys = KEY_KINDS.filter((k) => w.allowedKinds.includes(k))
  if (keys.length) shown.push({ id: 'keys', label: 'welcome.ai.keys', onlyKinds: keys })
  const subscriptions = w.sharedSubscriptions || canOptIn
  if (subscriptions && w.allowedKinds.includes('anthropic-oauth')) shown.push({ id: 'claude', label: 'welcome.ai.claude', kind: 'anthropic-oauth' })
  if (subscriptions && w.allowedKinds.includes('chatgpt')) shown.push({ id: 'chatgpt', label: 'welcome.ai.chatgpt', kind: 'chatgpt' })
  return shown
}

const quietLink = 'font-medium text-ink underline decoration-line-strong underline-offset-4 hover:decoration-ink disabled:opacity-50'

/** The team's ways, the dialog of the one chosen, and what happens after it (does AI answer now?): ConnectAiPanel's and
 * Home's line's. */
function useTeamWays(onConnected?: () => void) {
  const t = useT()
  const locale = useLocale()
  const owner = useMe()?.user.role === 'owner'
  const [ways, setWays] = useState<Ways | null>(null)
  const [open, setOpen] = useState<Way | null>(null)
  const [checking, setChecking] = useState<Way['id'] | null>(null)
  const [error, setError] = useState<string | null>(null)
  // the refusal behind `error`: the admin step-up's gets "Confirm it's you" (ErrorNote `error`), then the ways are read again
  const [failure, setFailure] = useState<unknown>(undefined)
  const [readTick, setReadTick] = useState(0)
  useEffect(() => {
    let live = true
    waysOf(false).then((w) => { if (live) { setWays(w); setError(null); setFailure(undefined) } }, (e) => { if (live) { setError(errorText(e, locale, t('error.network'))); setFailure(e) } })
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readTick])
  const reread = () => setReadTick((n) => n + 1)
  const done = async () => {
    const used = open?.id ?? null
    setOpen(null)
    setChecking(used)
    setError(null)
    setFailure(undefined)
    try {
      if (!(await answersNow())) setError(t('welcome.ai.notYet'))
      else onConnected?.()
    } finally {
      setChecking(null)
    }
  }
  /** a way chosen: a subscription while the team does not share one asks the owner first (the same warning and
   * acknowledgement as the switch in Admin › Team settings), turns sharing on, then opens its sign-in */
  const choose = async (way: Way) => {
    if (!ways) return
    if (way.id !== 'keys' && !ways.sharedSubscriptions) {
      if (!(await confirmSharedSubscriptions())) return
      setError(null)
      setFailure(undefined)
      try {
        const r = await api.call(API.updateCredentialSettings, { body: { sharedSubscriptions: true, acknowledgedSharedSubscriptionRisk: true } })
        setWays({ ...ways, sharedSubscriptions: r.sharedSubscriptions })
        if (!r.sharedSubscriptions) { setError(t('credentials.sharedSubscriptionsOff')); return }
      } catch (e) {
        setError(errorText(e, locale, t('error.network')))
        setFailure(e)
        return
      }
    }
    setOpen(way)
  }
  const dialog = open && ways && <Dialog ways={ways} personal={false} kind={open.kind} onlyKinds={open.onlyKinds} onClose={() => setOpen(null)} onDone={() => void done()} />
  return { ways, shown: ways ? waysShown(ways, owner) : [], choose: (way: Way) => void choose(way), checking, error, failure, retry: () => (ways ? setError(null) : reread()), dialog }
}

/**
 * The welcome step's way to connect (and the "AI 연결" dialog's): the ways at once, one stack of equal rows, the same
 * kind of button each ("API 키로 연결" first; none marked or emphasised); each opens the dialog on its way. No line to
 * Admin › AI accounts under them (removed with fix/onboarding-after-setup: an expert page in a non-developer's first
 * screen; other providers stay in Admin, where an owner who looks for them finds them). The team's connection: the
 * owner's or an admin's. Home has its own one line (NoAiCard).
 */
export function ConnectAiPanel({ disabled, onConnected }: { disabled?: boolean; onConnected?: () => void }) {
  const t = useT()
  const { ways, shown, choose, checking, error, failure, retry, dialog } = useTeamWays(onConnected)
  return (
    <div className="space-y-3" data-testid="connect-ai">
      {!ways && !error ? <Skeleton lines={2} /> : (
        <>
          {shown.length > 0 && (
            <div className="flex flex-col gap-2 sm:max-w-sm" data-testid="welcome-ai-ways">
              {shown.map((w) => (
                <div key={w.id} className="relative">
                  <Button variant="secondary" className="w-full" busy={checking === w.id} disabled={disabled || checking !== null} onClick={() => choose(w)} data-way={w.id} data-testid={`welcome-ai-${w.id}`}>
                    <span className={clsx('min-w-0 flex-1 truncate text-left', w.id === 'keys' && 'pr-7 max-md:pr-9')}>{t(w.label)}</span>
                  </Button>
                  {/* where a key comes from, for someone who never made one (launch walk s14/s15): behind a (?) on the
                      button's right edge, not a paragraph under it (owner 12-13: "지저분해 보이잖아") */}
                  {w.id === 'keys' && <HelpTip label={t('welcome.ai.keysHelpLabel')} text={t('welcome.ai.keysHelp')} className="absolute top-1/2 right-1 -translate-y-1/2 max-md:right-0" testId="welcome-ai-keys-help" />}
                </div>
              ))}
            </div>
          )}
        </>
      )}
      {error && <ErrorNote error={failure} onRetry={isStepUpRefusal(failure) ? retry : undefined}>{error}</ErrorNote>}
      {dialog}
    </div>
  )
}

/**
 * One button that opens the same dialog: "AI 연결하기" (the team's, every way, the API key first) or, with `personal`, "내 AI 연결하기" (one's own, every way). `quiet`: a text link, for a
 * second way under another action. `row`: a plain button with these classes and `children` as its content (the setup
 * row, SetupRow.tsx). `panel` (the team's; the setup row and the welcome steps' end screen): a dialog
 * titled "AI 연결" with the welcome step's three ways (ConnectAiPanel), closed once AI answers.
 */
export function ConnectAiButton({ personal = false, panel = false, size = 'sm', quiet, label, row, children, ...props }: {
  personal?: boolean; panel?: boolean; size?: 'sm' | 'md'; quiet?: boolean; label?: MessageKey; row?: string; children?: ReactNode
} & Record<`data-${string}`, string>) {
  const t = useT()
  const locale = useLocale()
  const [ways, setWays] = useState<Ways | null>(null)
  const [panelOpen, setPanelOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [checking, setChecking] = useState(false)
  const text = t(label ?? (personal ? 'aiAccess.connectOwn' : 'aiAccess.connectTeam'))
  const start = async () => {
    if (panel && !personal) { setPanelOpen(true); return }
    setLoading(true)
    try {
      setWays(await waysOf(personal))
    } catch (e) {
      toast({ level: 'error', text: errorText(e, locale, t('error.network')) })
    } finally {
      setLoading(false)
    }
  }
  const done = async () => {
    setWays(null)
    setChecking(true)
    try {
      if (!(await answersNow())) toast({ level: 'warn', text: t('welcome.ai.notYet') })
    } finally {
      setChecking(false)
    }
  }
  return (
    <>
      {row ? (
        <button type="button" className={row} disabled={loading || checking} aria-busy={loading || checking || undefined} onClick={() => void start()} {...props}>{children ?? text}</button>
      ) : quiet ? (
        <button type="button" className={quietLink} disabled={loading || checking} onClick={() => void start()} {...props}>{text}</button>
      ) : (
        <Button size={size} variant="primary" busy={loading || checking} onClick={() => void start()} {...props}>{text}</Button>
      )}
      {ways && <Dialog ways={ways} personal={personal} onClose={() => setWays(null)} onDone={() => void done()} />}
      <PanelDialog open={panelOpen} onClose={() => setPanelOpen(false)} />
    </>
  )
}

/** "AI 연결": the welcome step's equal ways (ConnectAiPanel) in a dialog, closed once AI answers */
function PanelDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT()
  return (
    <Modal open={open} onClose={onClose} title={t('aiConnect.dialogTitle')}>
      <div data-testid="connect-ai-dialog">
        <p className="mb-4 text-sm text-balance text-muted">{t('welcome.ai.why')}</p>
        <ConnectAiPanel onConnected={onClose} />
      </div>
    </Modal>
  )
}

/** "내 AI 연결하기": a quiet text action beside Home's one button */
const quietAction = 'inline-flex min-h-9 items-center gap-1 rounded-md px-1 text-sm font-medium text-muted transition hover:text-ink disabled:opacity-50 max-md:min-h-11'

/**
 * Home while no AI answers this person (docs/DECISIONS.md "Y — Home shows one thing at a time"; QA TC-5447, the owner:
 * the old card was "garbage"): ONE quiet line under the greeting, right over the box, in place of the top row (the
 * welcome steps' "continue" row, the goal card) and of the suggestions, which would all fail. No frame, no heading, one
 * button: the greeting stays the page's hero, the line is the step before the box.
 * The owner and admins: "AI를 연결하면 바로 시작할 수 있어요" [AI 연결하기], opening the "AI 연결" dialog with the team's
 * ways as equal buttons (API 키로 연결 first; Claude 구독 연결, ChatGPT 구독 연결 while the team shares subscriptions, or
 * for the owner, who turns sharing on from there). No way is the one button: none is the default. Anyone else: "아직 쓸 수 있는 AI가 없어요"
 * [팀장·관리자에게 연결 요청하기] (one notice per owner and admin, then "알렸어요"), and, where the team allows personal
 * connections, a quiet "내 AI 연결하기" beside it. On a computer the line and its actions sit in one row; on a phone
 * the line, then the actions under it, centred like the greeting.
 */
export function NoAiCard() {
  const t = useT()
  const { action, requested, sending, failed, ask } = useAiAccess()
  const row = 'flex flex-wrap items-center justify-center gap-x-3 gap-y-2 text-center'
  const frame = 'mb-6 max-md:mt-5 max-md:mb-0'
  if (action === 'connect_team') return <ConnectTeamLine className={clsx(frame, row)} />
  return (
    <section role="status" className={clsx(frame, row)} data-testid="no-ai-card" data-action={action}>
      <p className="text-sm leading-6 text-pretty text-muted max-md:basis-full" data-testid="no-ai-line">{t(requested ? 'aiAccess.banner.asked' : 'home.noAi.member')}</p>
      {!requested && (
        <Button variant="primary" busy={sending} onClick={() => void ask()} data-testid="ai-access-button" data-action="ask_owner">
          {sending ? t('aiAccess.asking') : t('home.noAi.ask')}
        </Button>
      )}
      {action === 'connect_own' && <ConnectAiButton personal row={quietAction} data-testid="no-ai-own" />}
      {failed && <p role="alert" className="basis-full text-xs text-danger">{t('aiAccess.askFailed')}</p>}
    </section>
  )
}

/** The owner's and an admin's line: one "AI 연결하기" button opening the team's ways (TeamWaysButtons). */
function ConnectTeamLine({ className }: { className: string }) {
  const t = useT()
  return (
    <section aria-labelledby="no-ai-line" className={className} data-testid="no-ai-card" data-action="connect_team">
      <p id="no-ai-line" className="text-sm leading-6 text-pretty text-muted max-md:basis-full" data-testid="no-ai-line">{t('home.noAi.connect')}</p>
      <TeamWaysButtons />
    </section>
  )
}

/** The team's ways as Home's no-AI line has them: one "AI 연결하기" button opening the "AI 연결" dialog with the ways as
 * equal buttons (API 키로 연결 first, none recommended: docs/decisions/20261207-no-ai-connection-default.md); nothing while
 * the team has no way. The line, and the My setup card's AI row (MemberWelcome.tsx). `small`: a card row's button (44 px
 * on a phone). */
export function TeamWaysButtons({ small }: { small?: boolean }) {
  const t = useT()
  const { ways, shown, error, failure, retry } = useTeamWays()
  const [open, setOpen] = useState(false)
  return (
    <>
      {!ways && !error && <span aria-hidden className={clsx('w-32 animate-pulse rounded-lg bg-subtle', small ? 'h-8' : 'h-9')} />}
      {shown.length > 0 && (
        <Button variant="primary" size={small ? 'sm' : undefined} className={small ? 'max-md:min-h-11' : undefined} onClick={() => setOpen(true)} data-testid="no-ai-connect">
          {t('aiAccess.connectTeam')}
        </Button>
      )}
      {error && <div className="basis-full text-left"><ErrorNote error={failure} onRetry={isStepUpRefusal(failure) ? retry : undefined}>{error}</ErrorNote></div>}
      <PanelDialog open={open} onClose={() => setOpen(false)} />
    </>
  )
}
