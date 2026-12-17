// ask_user: the AI asks back mid-answer (options and/or free text), browser_site: the in-app browser wants an
// office-network address, and dev_env_site: a dev-environment command needs a site that is not allowed. Answered with POST /api/turns/:id/answer; closed by turn.request.closed (answered in
// another window, timed out, turn ended). Ordinary form controls (buttons / checkboxes) for keyboards
// and screen readers. The AI's own questions can also be answered from the message box (lib/askAnswer.ts): what is
// ticked here goes along with that answer when the question takes several. The same card outside a turn (a scheduled
// task's card shown again in Settings, "다시 확인") passes its own `onAnswer`. The server's yes/no cards are two buttons
// ([허용 안 함] [이번만 허용]) with what they let happen as plain lines; a server card that says its three choices are
// buttons (`buttons`: a room's change card) shows them in one row in the same order, the main one last
// ([허용 안 함] [이 방에서는 항상 허용] [이번만 허용]; stacked on a phone, the main one on top and first in the page: ChoiceRow,
// as the address and dev-environment cards) with its one line under them (`note`). The AI's own question that takes
// one choice: a press on an option answers it (one click per decision, QA TC-ask1-15), the options being buttons; while
// the card's own box holds typed text they are off (nothing typed is lost) and [답하기] sends the text. A server card
// with more choices keeps its radios and [답하기]; a question that takes several keeps its checkboxes and [답하기].
import { TYPED } from '../../lib/provenance'
import clsx from 'clsx'
import { Globe, MessageCircleQuestion, ShieldAlert } from 'lucide-react'
import { type ReactNode, useContext, useEffect, useId, useRef, useState } from 'react'
import { api, API, errorText, isApiError } from '../../lib/api'
import { BoxAnswers, forgetForm, forgetPicks, rememberForm, rememberPicks } from '../../lib/askAnswer'
import { useFolderWords } from '../../lib/folderLabels'
import { issueText } from '../../lib/skillIssues'
import { useLocale, useT } from '../../i18n'
import { useChats, type OpenRequest } from '../../store/chats'
import { PRODUCT_NAMED_AFTER_AI, type ConfirmDetail, type IntegrationList, type Locale, type SkillWritePreview } from '@mycel/shared/api'
import { ALL_SITES_ANSWER, askFormAnswer, type AskFormAnswer, type AskFormValue, type AskQuestion } from '@mycel/shared'
import { navigateTo } from '../../lib/nav'
import { isPhone } from '../../lib/screenHistory'
import { toast } from '../../store/ui'
import { useSession } from '../../store/session'
import { Button, inputCls } from '../ui'
import { SecretWarning, useSecretHold } from './SecretWarning'
import { ShareAskRows } from './ShareCard'
import { TemplatePicker } from './TemplatePicker'
import { Markdown } from '../LazyMarkdown'
import { destinations, foldsField, isPayload, payloadLines } from '../../lib/cardPayload'
import { gathers, joinLock, pressPlan, type CardLike } from '../../lib/cardBatch'
import { openTeamFile } from '../../lib/sidePanel'
import { isConnectionIcon, logoOfConnection } from '../../lib/connectionLogo'
import { readIntegrations, SHARED, useCachedRead } from '../../store/listCache'
import { formatCardTime, formatSize } from '../../lib/format'

/** a card's turn and id: where a folded detail's whole text is read (GET /api/turns/:id/requests/:requestId/details/:index) */
type FullAt = { turnId: string; requestId: string }

type AnswerBody = Parameters<ReturnType<typeof useChats.getState>['answer']>[1]

/** A connector's card (AskUserRequest.connection): the connection's logo beside the question, from the reader's own
 * list (lib/connectionLogo.ts), so "Send to Bright Data?" shows Bright Data's mark; nothing when the reader does not
 * see that connection or it has no logo (no letter tile here: the question names it). */
function ConnectionMark({ id }: { id: string | undefined }) {
  const list = useCachedRead<IntegrationList>(id ? SHARED.integrations : null, readIntegrations, { minAgeMs: 5 * 60_000 })
  const conn = id ? list.data?.items.find((i) => i.id === id) : undefined
  const src = conn ? logoOfConnection(conn) : undefined
  const [failed, setFailed] = useState(false)
  if (!src || failed) return null
  return (
    <span className={clsx('mt-0.5 flex size-5 shrink-0 items-center justify-center overflow-hidden rounded-md border border-line bg-white', !isConnectionIcon(src) && 'p-0.5')} data-testid="ask-connection-logo">
      <img src={src} alt="" className={clsx('size-full', isConnectionIcon(src) ? 'object-cover' : 'object-contain')} onError={() => setFailed(true)} />
    </span>
  )
}

export default function AskCard({ req, onAnswer }: { req: Pick<OpenRequest, 'request'> & { turnId?: string }; onAnswer?: (requestId: string, body: AnswerBody) => Promise<void> }) {
  const t = useT()
  const locale = useLocale()
  const storeAnswer = useChats((s) => s.answer)
  const answer = onAnswer ?? storeAnswer
  const [picked, setPicked] = useState<string[]>([])
  const [text, setText] = useState('')
  /** typed in the card's own box once: it keeps that box (see inBox) */
  const [typedHere, setTypedHere] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const name = useId()
  /** the own answer looks like a key: it waits for "Send anyway" (SecretWarning) */
  const secret = useSecretHold(text)
  const textRef = useRef<HTMLTextAreaElement>(null)
  const r = req.request
  /** where a long detail's whole text is read (ConfirmDetail.fullChars): the card's own turn */
  const full = req.turnId ? { turnId: req.turnId, requestId: r.requestId } : null
  const boxAnswers = useContext(BoxAnswers)
  useEffect(() => rememberPicks(r.requestId, picked), [r.requestId, picked])
  useEffect(() => () => forgetPicks(r.requestId), [r.requestId])

  const run = async (body: AnswerBody) => {
    setBusy(true)
    setError(null)
    try {
      await answer(r.requestId, body)
      // the address card's "Allow all websites (turn off in Settings)" (server/src/tools/url-gate.ts): say it is on, and
      // where it goes off, only once Me says so (an admin may have turned the team's switch off while the card was open:
      // then the address opened and the switch stayed off)
      if (body.kind === 'ask_user' && r.kind === 'ask_user' && r.origin === 'server' && body.answer === ALL_SITES_ANSWER) void toastWhenOn(t)
    } catch (e) {
      setError(errorText(e, locale, t('error.network')))
      setBusy(false)
    }
  }

  if (r.kind === 'browser_site') {
    // a public site the AI wants to use in the person's own Chrome (docs/decisions/20261128-trina-in-chrome.md): its own
    // title, and Always names the site it keeps for good (no `site`: no Always); the same answers as the office card
    const chromeSite = r.chrome === true
    // one question for everything (docs/decisions/20261217-chrome-ext-one-prompt.md): Allow once / Always allow / Don't
    // allow, and Always allow covers every site and the browsing history in all the person's profiles
    const everything = chromeSite && r.everything === true
    const choices = everything ? (
      <ChoiceRow
        className="pt-1"
        busy={busy}
        error={error}
        choices={[
          { label: t('browser.allowOnce'), onClick: () => void run({ kind: 'browser_site', decision: 'once' }) },
          { label: t('browser.allowAlways'), onClick: () => void run({ kind: 'browser_site', decision: 'everything' }), testId: 'site-card-everything' },
          { label: t('devEnvSite.deny'), onClick: () => void run({ kind: 'browser_site', decision: 'deny' }) },
        ]}
      />
    ) : (
      <ChoiceRow
        className="pt-1"
        busy={busy}
        error={error}
        // the team's "Always allow" switch is off (Admin › Team AI settings): no Always on this card
        choices={withAll(
          withAlways(
            { label: t('browser.allowOnce'), onClick: () => void run({ kind: 'browser_site', decision: 'once' }) },
            r.noAlways || (chromeSite && !r.site) ? null : { label: chromeSite ? t('ask.chromeAlways', { site: r.site! }) : t('browser.allowAlways'), onClick: () => void run({ kind: 'browser_site', decision: 'always' }), testId: 'site-card-always' },
            { label: t('devEnvSite.deny'), onClick: () => void run({ kind: 'browser_site', decision: 'deny' }) },
          ),
          // "이 프로필에서 모든 사이트 허용" (docs/decisions/20261129-chrome-profile-allow-all.md): the server offers it on a
          // Chrome site card where the team allows it; kept for that profile, changed in Settings › AI browser
          chromeSite && r.allSites ? { label: t('ask.chromeAllSites'), onClick: () => void run({ kind: 'browser_site', decision: 'all' }), testId: 'site-card-all' } : null,
        )}
      />
    )
    // an office-network address in the person's Chrome says so (QA TC-9642: it read "in the in-app browser")
    const chromeTitle = t(r.office ? 'ask.chromeOfficeTitle' : 'ask.chromeSiteTitle', { host: r.host, profile: r.profile ?? 'Chrome' })
    if (chromeSite)
      return (
        <div className="my-3 rounded-2xl border border-warn/40 px-4 py-3" role="group" aria-label={chromeTitle} data-testid="site-card" data-chrome="">
          <p className="flex items-start gap-1.5 text-sm font-medium">
            <Globe size={16} className="mt-0.5 shrink-0 text-warn" aria-hidden /> <span className="min-w-0 break-words">{chromeTitle}</span>
          </p>
          <div className="mt-1 space-y-2 text-sm">
            <p className="line-clamp-2 break-all text-xs text-faint" title={r.url}>
              {r.url}
            </p>
            {choices}
            {everything && <p className="text-xs text-muted" data-testid="site-card-everything-note">{t('ask.chromeEverythingNote')}</p>}
            {/* "모든 프로필에 적용" (docs/decisions/20261130-browser-all-profiles.md): every profile of the person, now and
                later; a link under the buttons, not a fifth button */}
            {r.allProfiles && !everything && (
              <div className="flex justify-center sm:justify-end">
                <button type="button" className="touch-hit text-xs font-medium text-accent-text hover:underline disabled:opacity-50" title={t('ask.chromeAllProfilesFull')} disabled={busy} onClick={() => void run({ kind: 'browser_site', decision: 'all_profiles' })} data-testid="site-card-all-profiles">
                  {t('ask.chromeAllProfiles')}
                </button>
              </div>
            )}
          </div>
        </div>
      )
    return (
      <div className="my-3 rounded-2xl border border-warn/40 px-4 py-3" role="group" aria-label={t('ask.siteTitle')} data-testid="site-card">
        <p className="flex items-center gap-1.5 text-xs font-medium text-warn">
          <Globe size={14} aria-hidden /> {t('ask.siteTitle')}
        </p>
        <div className="mt-1 space-y-2 text-sm">
          <p>{t('ask.siteBody', { host: r.host })}</p>
          <p className="truncate text-xs text-faint" title={r.url}>
            {r.url}
          </p>
          {r.reason && <p className="text-xs text-muted">{r.reason}</p>}
          {choices}
        </div>
      </div>
    )
  }

  // a dev-environment command needs sites that are not allowed: only the person who owns the turn gets this card. One
  // card for every host of the command (docs/decisions/20261207-devenv-net-one-card.md): "Allow all sites" (the
  // person's command internet: all sites) first where the server offers it, "only these sites" grants exactly the
  // hosts listed, "this answer only" in place of both when the team's Always switch is off (noAlways)
  if (r.kind === 'dev_env_site') {
    const hosts = r.hosts?.length ? r.hosts : [r.host]
    const title = hosts.length === 1 && !r.more ? t('devEnvSite.title', { host: hosts[0]! }) : t('devEnvSite.titleMany', { count: hosts.length + (r.more ?? 0) })
    const pick = (decision: 'all' | 'always' | 'once' | 'deny') => () => void run({ kind: 'dev_env_site', decision })
    const deny: Choice = { label: t('devEnvSite.deny'), onClick: pick('deny'), testId: 'dev-env-site-deny' }
    const once: Choice = { label: t('devEnvSite.allowOnce'), onClick: pick('once'), testId: 'dev-env-site-once' }
    const only: Choice = { label: t(hosts.length === 1 ? 'devEnvSite.allowOnly' : 'devEnvSite.allowOnlyMany'), onClick: pick('always'), testId: 'dev-env-site-always' }
    const all: Choice = { label: t('devEnvSite.allowAll'), onClick: pick('all'), testId: 'dev-env-site-all' }
    const choices = r.noAlways ? [once, deny] : [...(r.full === 'yes' ? [all] : []), r.listFull ? once : only, deny]
    return (
      <div className="my-3 overflow-hidden rounded-2xl border border-warn/40" role="group" aria-label={title} data-testid="dev-env-site-card">
        <div className="flex items-center gap-2 bg-warn-soft px-4 py-2.5 text-sm font-semibold text-warn">
          <Globe size={16} aria-hidden /> <span className="min-w-0 break-all">{title}</span>
        </div>
        <div className="space-y-2 px-4 py-3 text-sm">
          {(hosts.length > 1 || !!r.more) && (
            <ul className="flex flex-wrap gap-1.5" data-testid="dev-env-site-hosts">
              {hosts.map((x) => <li key={x} className="break-all rounded-md bg-subtle px-2 py-0.5 font-mono text-xs">{x}</li>)}
              {/* the rest open only with "Allow all sites": said so only where the card offers it */}
              {!!r.more && <li className="px-1 py-0.5 text-xs text-muted" data-testid="dev-env-site-more">{t(r.full === 'yes' && !r.noAlways ? 'devEnvSite.more' : 'devEnvSite.moreNotHere', { count: r.more })}</li>}
            </ul>
          )}
          {r.command && <pre className="max-h-24 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-subtle px-2 py-1 font-mono text-xs text-muted" data-testid="dev-env-site-command">{r.command}</pre>}
          <p className="text-xs text-muted" data-testid="dev-env-site-body">{r.full === 'team_off' && !r.noAlways ? t(hosts.length === 1 ? 'devEnvSite.teamOff' : 'devEnvSite.teamOffMany') : r.full === 'yes' && !r.noAlways ? t('devEnvSite.bodyAll') : t('devEnvSite.bodyOnly')}</p>
          {/* next to "Allow all sites", what the other yes keeps: the sites stay on her list */}
          {r.full === 'yes' && !r.noAlways && !r.listFull && <p className="text-xs text-muted" data-testid="dev-env-site-keeps">{t('devEnvSite.onlyKeeps', { button: only.label })}</p>}
          {/* the person's own list is full: no Always, and where to make room */}
          {r.listFull && !r.noAlways && <p className="text-xs text-muted" data-testid="dev-env-site-full">{t('devEnvSite.listFull')}</p>}
          <ChoiceRow className="pt-1" busy={busy} error={error} choices={choices} />
        </div>
      </div>
    )
  }

  // a connect_service card is ConnectCard (Messages.tsx): its key never goes through /answer
  if (r.kind === 'connect_service') return null

  const options = r.options ?? []
  const fromServer = r.origin === 'server'
  // which artifact template (AskUserRequest.templates, added by the server): the picker, one press answers
  if (!fromServer && r.templates?.length && !r.multiple && !r.questions)
    return <TemplatePicker r={r} busy={busy} picked={picked[0]} error={error} titleId={`${name}-q`} onPick={(v) => { setPicked([v]); void run({ kind: 'ask_user', provenance: TYPED, answer: v }) }} onSkip={() => void run({ kind: 'ask_user', provenance: TYPED, answer: null })} />
  // the AI asks several things at once (shared/src/ask-questions.ts): one short form, one send
  if (!fromServer && r.questions && r.questions.length > 1) return <AskForm r={r} questions={r.questions} run={run} busy={busy} error={error} inBox={!onAnswer && boxAnswers === r.requestId} />
  // the message box under the chat answers this question (lib/askAnswer.ts, docs/DECISIONS.md "The message box answers
  // the AI's open question"): typing goes there only, so the card has no second text box and no second secrets line,
  // just a line saying where to type (TRINA-24). Text already typed here (the card became the box's question later,
  // when an older one closed) keeps its box.
  const inBox = !fromServer && !onAnswer && boxAnswers === r.requestId && !typedHere
  const allowText = (r.allowText ?? options.length === 0) && !inBox
  const value: string | string[] | null = r.multiple ? [...picked, ...(text.trim() ? [text.trim()] : [])] : (picked[0] ?? (text.trim() || null))
  const ready = Array.isArray(value) ? value.length > 0 : !!value
  // one press answers only the AI's own single-choice question; a server card's choices (more than its two-button and
  // three-button forms above) keep radios and [답하기]: the press there is a decision the card weighs
  const onePress = !fromServer && !r.multiple
  const toggle = (v: string) => setPicked((p) => (r.multiple ? (p.includes(v) ? p.filter((x) => x !== v) : [...p, v]) : [v]))

  // the server's yes/no (a change in a room, saving where more people see it, a team skill, an address, a send): two
  // buttons, "no" neutral and "yes" primary, like Claude Code's permission prompt. The first option is the yes. A
  // question with more choices is the form below (one press answers it).
  if (fromServer && !allowText && !r.multiple && options.length === 2) {
    const [yes, no] = options as [(typeof options)[number], (typeof options)[number]]
    const pick = (v: string) => {
      setPicked([v])
      void run({ kind: 'ask_user', provenance: TYPED, answer: v })
    }
    return (
      <div className="my-3 rounded-2xl border border-warn/40 px-4 py-3" role="group" aria-labelledby={`${name}-q`} data-testid="ask-card" data-origin="server" data-kind="confirm">
        <p className="flex items-center gap-1.5 text-xs font-medium text-warn">
          <ShieldAlert size={14} aria-hidden /> {t('ask.serverTitle')}
        </p>
        {/* a share or a stop (AskUserRequest.share): the files and people as rows, the card its result card becomes */}
        {r.share ? <ShareAskRows ask={r.share} titleId={`${name}-q`} /> : (
          <div className="mt-1 flex items-start gap-2">
            <ConnectionMark id={r.connection?.id} />
            <p id={`${name}-q`} className="min-w-0 flex-1 whitespace-pre-wrap text-sm font-medium [overflow-wrap:anywhere]">
              <QuestionText r={r} />
            </p>
          </div>
        )}
        {r.preview && <div className="mt-2.5"><SkillPreview p={r.preview} /></div>}
        {!r.share && r.details?.length ? <Details items={r.details} plain full={full} /> : null}
        <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
          {error && <span role="alert" className="mr-auto text-xs text-danger">{error}</span>}
          <Button size="sm" variant="ghost" disabled={busy} busy={busy && picked[0] === no.value} onClick={() => pick(no.value)} data-testid="ask-no">
            {no.label}
          </Button>
          <Button size="sm" variant="primary" disabled={busy} busy={busy && picked[0] === yes.value} onClick={() => pick(yes.value)} data-testid="ask-yes">
            {yes.label}
          </Button>
        </div>
        {r.note && <p className="mt-2 text-right text-xs text-muted" data-testid="ask-note">{r.note}</p>}
      </div>
    )
  }
  // a server notice with one choice (the one notice before a connection's first use in a shared chat): one press, never a
  // radio to pick and then a second button to send
  if (fromServer && !allowText && !r.multiple && options.length === 1) {
    const only = options[0]!
    return (
      <div className="my-3 rounded-2xl border border-warn/40 px-4 py-3" role="group" aria-labelledby={`${name}-q`} data-testid="ask-card" data-origin="server" data-kind="notice">
        <p className="flex items-center gap-1.5 text-xs font-medium text-warn">
          <ShieldAlert size={14} aria-hidden /> {t('ask.serverTitle')}
        </p>
        <p id={`${name}-q`} className="mt-1 whitespace-pre-wrap text-sm font-medium [overflow-wrap:anywhere]">
          <QuestionText r={r} />
        </p>
        {r.details?.length ? <Details items={r.details} plain full={full} /> : null}
        <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
          {error && <span role="alert" className="mr-auto text-xs text-danger">{error}</span>}
          <Button size="sm" variant="primary" disabled={busy} busy={busy} onClick={() => { setPicked([only.value]); void run({ kind: 'ask_user', provenance: TYPED, answer: only.value }) }} data-testid="ask-yes">
            {only.label}
          </Button>
        </div>
        {r.note && <p className="mt-2 text-right text-xs text-muted" data-testid="ask-note">{r.note}</p>}
      </div>
    )
  }
  // a server card whose three choices are buttons (a room's change card): once, always here, no (the server's order:
  // the first the main one, the last the quiet "no"); a connector card's four: once, always (this tool), always for
  // the whole connector, no (docs/decisions/20261123-one-always-allow.md). The same compact card, the buttons shown in
  // the yes/no card's order (ChoiceRow: on a computer the "no" first, the main one last); the line under them says
  // what "always" covers
  if (fromServer && !allowText && !r.multiple && r.buttons && (options.length === 3 || (options.length === 4 && r.row))) {
    const pick = (v: string) => {
      setPicked([v])
      void run({ kind: 'ask_user', provenance: TYPED, answer: v })
    }
    return (
      <div className="my-3 rounded-2xl border border-warn/40 px-4 py-3" role="group" aria-labelledby={`${name}-q`} data-testid="ask-card" data-origin="server" data-kind="buttons">
        <p className="flex items-center gap-1.5 text-xs font-medium text-warn">
          <ShieldAlert size={14} aria-hidden /> {t('ask.serverTitle')}
        </p>
        {r.share ? <ShareAskRows ask={r.share} titleId={`${name}-q`} /> : (
          <div className="mt-1 flex items-start gap-2">
            <ConnectionMark id={r.connection?.id} />
            <p id={`${name}-q`} className="min-w-0 flex-1 whitespace-pre-wrap text-sm font-medium [overflow-wrap:anywhere]">
              <QuestionText r={r} />
            </p>
          </div>
        )}
        {/* a project skill whose name is taken elsewhere: another name, or the one that runs (docs/DECISIONS.md "Project skills") */}
        {r.preview && <div className="mt-2.5"><SkillPreview p={r.preview} /></div>}
        {!r.share && r.details?.length ? <Details items={r.details} plain full={full} /> : null}
        <ChoiceRow
          className="mt-3"
          busy={busy}
          error={error}
          choices={options.map((o): Choice => ({ label: o.label, onClick: () => pick(o.value), busy: busy && picked[0] === o.value, testId: 'ask-choice', value: o.value }))}
        />
        {r.note && <p className="mt-2 text-xs text-muted sm:text-right" data-testid="ask-note">{r.note}</p>}
      </div>
    )
  }
  return (
    <form
      className={clsx('my-3 overflow-hidden rounded-2xl border', fromServer ? 'border-warn/40' : 'border-line')}
      data-testid="ask-card"
      data-origin={fromServer ? 'server' : 'ai'}
      onSubmit={(e) => {
        e.preventDefault()
        if (ready && secret.pass()) void run({ kind: 'ask_user', provenance: TYPED, answer: value })
      }}
    >
      {fromServer ? (
        <div className="flex items-center gap-2 bg-warn-soft px-4 py-2.5 text-sm font-semibold text-warn">
          <ShieldAlert size={16} aria-hidden /> {t('ask.serverTitle')}
        </div>
      ) : (
        <div className="flex items-center gap-2 bg-subtle px-4 py-2.5 text-sm font-semibold">
          <MessageCircleQuestion size={16} className="text-accent-text" aria-hidden /> {t('ask.title')}
        </div>
      )}
      {/* the padding sits on a wrapper: a <legend> ignores its fieldset's top padding and would touch the header */}
      <div className="px-4 pt-3.5 pb-3">
        <fieldset className="space-y-2">
          <legend className="mb-2.5 whitespace-pre-wrap text-sm font-medium [overflow-wrap:anywhere]">{fromServer ? <QuestionText r={r} /> : r.question}</legend>
          {fromServer && r.preview && <SkillPreview p={r.preview} />}
          {fromServer && r.details?.length ? <Details items={r.details} full={full} /> : null}
          {/* the AI's own question with one choice: each option is a button that answers at once; off while the card's
              own box holds typed text. A server card's choices (a decision with a card's weight) are picked, then sent */}
          {options.length > 0 && onePress && (
            <div className="flex flex-col gap-1.5">
              {options.map((o) => (
                <button
                  key={o.value}
                  type="button"
                  disabled={busy || !!text.trim()}
                  aria-busy={busy && picked[0] === o.value ? true : undefined}
                  onClick={() => {
                    setPicked([o.value])
                    void run({ kind: 'ask_user', provenance: TYPED, answer: o.value })
                  }}
                  className={clsx('flex items-center gap-2 rounded-lg border px-3 py-2 text-left text-sm [overflow-wrap:anywhere] disabled:cursor-not-allowed disabled:opacity-50', busy && picked[0] === o.value ? 'border-accent bg-accent-soft' : 'border-line hover:bg-hover')}
                  data-testid="ask-option"
                >
                  {o.label}
                </button>
              ))}
            </div>
          )}
          {options.length > 0 && !onePress && (
            <div className="flex flex-col gap-1.5">
              {options.map((o) => (
                <label key={o.value} className={clsx('flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm', picked.includes(o.value) ? 'border-accent bg-accent-soft' : 'border-line hover:bg-hover')}>
                  <input type={r.multiple ? 'checkbox' : 'radio'} name={name} value={o.value} checked={picked.includes(o.value)} onChange={() => toggle(o.value)} className="accent-[var(--c-accent)]" />
                  {o.label}
                </label>
              ))}
            </div>
          )}
          {/* a server card with four choices (the team folder card that also asks about file shares, with "Always allow"):
              its line about the file shares and what "Always allow" covers, as on the button cards */}
          {fromServer && r.note && <p className="whitespace-pre-wrap text-xs text-muted" data-testid="ask-note">{r.note}</p>}
          {allowText && (
            <textarea
              ref={textRef}
              aria-label={t('ask.ownAnswer')}
              className={clsx(inputCls, 'h-auto min-h-16 resize-y py-2')}
              placeholder={options.length ? t('ask.orType') : t('ask.typeAnswer')}
              value={text}
              onChange={(e) => {
                setText(e.target.value)
                setTypedHere(true)
                if (!r.multiple && e.target.value) setPicked([])
              }}
              data-testid="ask-text"
            />
          )}
          {inBox && (
            <p className="text-xs text-muted" data-testid="ask-in-box">
              {t(options.length ? 'ask.inBoxOr' : 'ask.inBox')}
            </p>
          )}
          {secret.held && (
            <div className="pt-1">
              <SecretWarning
                onSendAnyway={() => {
                  secret.release()
                  void run({ kind: 'ask_user', provenance: TYPED, answer: value })
                }}
                onEdit={() => {
                  secret.release()
                  textRef.current?.focus()
                }}
              />
            </div>
          )}
        </fieldset>
      </div>
      <div className="flex items-center justify-end gap-2 border-t border-line px-4 py-2.5">
        {error && <span role="alert" className="mr-auto text-xs text-danger">{error}</span>}
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => run({ kind: 'ask_user', provenance: TYPED, answer: null })}>
          {t('ask.skip')}
        </Button>
        {/* ticks to send, or text typed here; one choice is sent by its own button, and typing in the message box by
            that box's button */}
        {((!onePress && options.length > 0) || allowText) && (
          <Button size="sm" variant="primary" type="submit" disabled={!ready} busy={busy} data-testid="ask-send">
            {t('ask.send')}
          </Button>
        )}
      </div>
    </form>
  )
}

type AskRequest = Extract<OpenRequest['request'], { kind: 'ask_user' }>

/**
 * The AI's card that asks several things at once (docs/decisions/20261202-ask-several-questions.md), like Claude Code's
 * AskUserQuestion: each question on its own plain row (no box per question, so four still fit a phone) with its options
 * as small buttons (one picked, or several where it takes several) and, where the AI allows the person's own words, a
 * one-line box. One [답하기] sends the answers per question; the server writes the one text that names each question
 * with its answer (askFormAnswer); a question left blank says so. Typing in the message box answers the whole card, with what is picked here
 * (lib/askAnswer.ts composerAnswer).
 */
function AskForm({ r, questions, run, busy, error, inBox }: { r: AskRequest; questions: AskQuestion[]; run: (body: AnswerBody) => Promise<void>; busy: boolean; error: string | null; inBox: boolean }) {
  const t = useT()
  const [picks, setPicks] = useState<string[][]>(() => questions.map(() => []))
  const [texts, setTexts] = useState<string[]>(() => questions.map(() => ''))
  const values: AskFormAnswer[] = questions.map((q, i) => {
    const own = texts[i]?.trim() ?? ''
    const p = picks[i] ?? []
    return q.multiple ? [...p, ...(own ? [own] : [])] : own || p[0] || null
  })
  const key = JSON.stringify(values)
  useEffect(() => rememberForm(r.requestId, values), [r.requestId, key]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => forgetForm(r.requestId), [r.requestId])
  const typed = texts.join('\n')
  const secret = useSecretHold(typed)
  const answer = askFormAnswer(questions, values, t('ask.formBlank'))
  // the answers per question, never the composed text: the server writes that text, so the AI's questions and labels
  // never come back as words the person sent (re-audit 2026-12-03 P1-1)
  const form: AskFormValue = { form: values.map((v) => (Array.isArray(v) ? [...v] : v) as AskFormAnswer) }
  const pick = (i: number, v: string, multiple: boolean) => {
    setPicks((all) => all.map((p, j) => (j !== i ? p : multiple ? (p.includes(v) ? p.filter((x) => x !== v) : [...p, v]) : p[0] === v ? [] : [v])))
    // one choice: a pick takes the place of words typed for that question
    if (!multiple) setTexts((all) => all.map((x, j) => (j === i ? '' : x)))
  }
  const type = (i: number, v: string, multiple: boolean) => {
    setTexts((all) => all.map((x, j) => (j === i ? v : x)))
    if (!multiple && v) setPicks((all) => all.map((p, j) => (j === i ? [] : p)))
  }
  return (
    <form
      className="my-3 overflow-hidden rounded-2xl border border-line"
      data-testid="ask-card"
      data-origin="ai"
      data-kind="form"
      onSubmit={(e) => {
        e.preventDefault()
        if (answer && secret.pass()) void run({ kind: 'ask_user', provenance: TYPED, answer: form })
      }}
    >
      <div className="flex items-center gap-2 bg-subtle px-4 py-2.5 text-sm font-semibold">
        <MessageCircleQuestion size={16} className="text-accent-text" aria-hidden /> {t('ask.titleMany', { n: questions.length })}
      </div>
      <div className="space-y-3.5 px-4 pt-3.5 pb-3">
        {r.intro && <p className="whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{r.intro}</p>}
        {questions.map((q, i) => {
          const opts = q.options ?? []
          const multiple = !!q.multiple
          return (
            <fieldset key={i} className="min-w-0" data-testid="ask-question">
              <legend className="mb-1.5 text-sm font-medium [overflow-wrap:anywhere]">{q.question}</legend>
              {opts.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {opts.map((o) => {
                    const on = picks[i]?.includes(o.value) ?? false
                    return (
                      <button
                        key={o.value}
                        type="button"
                        aria-pressed={on}
                        disabled={busy}
                        onClick={() => pick(i, o.value, multiple)}
                        className={clsx('touch-hit max-w-full rounded-full border px-3 py-1 text-left text-sm [overflow-wrap:anywhere] disabled:opacity-50', on ? 'border-accent bg-accent-soft text-accent-text' : 'border-line hover:bg-hover')}
                        data-testid="ask-chip"
                      >
                        {o.label}
                      </button>
                    )
                  })}
                </div>
              )}
              {(q.allowText || !opts.length) && (
                <input
                  className={clsx(inputCls, opts.length > 0 && 'mt-1.5')}
                  aria-label={q.question}
                  placeholder={opts.length ? t('ask.orType') : t('ask.typeAnswer')}
                  value={texts[i] ?? ''}
                  disabled={busy}
                  onChange={(e) => type(i, e.target.value, multiple)}
                  data-testid="ask-question-text"
                />
              )}
            </fieldset>
          )
        })}
        {inBox && <p className="text-xs text-muted" data-testid="ask-in-box">{t('ask.inBoxOr')}</p>}
        {secret.held && (
          <SecretWarning
            onSendAnyway={() => {
              secret.release()
              if (answer) void run({ kind: 'ask_user', provenance: TYPED, answer: form })
            }}
            onEdit={() => secret.release()}
          />
        )}
      </div>
      <div className="flex items-center justify-end gap-2 border-t border-line px-4 py-2.5">
        {error && <span role="alert" className="mr-auto text-xs text-danger">{error}</span>}
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => run({ kind: 'ask_user', provenance: TYPED, answer: null })}>
          {t('ask.skip')}
        </Button>
        <Button size="sm" variant="primary" type="submit" disabled={!answer} busy={busy} data-testid="ask-send">
          {t('ask.send')}
        </Button>
      </div>
    </form>
  )
}

interface Choice { label: string; onClick: () => void; busy?: boolean; testId?: string; value?: string; disabled?: boolean }

/** the first paragraph of a card that reads differently since the press (server open-questions.ts CHANGED_MARK) */
const CHANGED = '⁣'
const changedLine = (q: string) => (q.startsWith(CHANGED) ? q.slice(1).split(/\n{2,}/)[0]!.trim() : null)

/** the server's value of an "Always allow" button (server chat/always-allow.ts ALWAYS_VALUE) */
const ALWAYS_CHOICE = '__always'
/** how long after its latest card a running answer's group stays closed to a press (the answer may go on with other work) */
export const CARDS_GATHER_MS = 8_000
/** True while more cards of the group may still come: the answer runs and its latest card is under CARDS_GATHER_MS old. */
function useCardsGathering(running: boolean, count: number): boolean {
  const [quietAt, setQuietAt] = useState(-1)
  useEffect(() => {
    if (!running) return
    const id = setTimeout(() => setQuietAt(count), CARDS_GATHER_MS)
    return () => clearTimeout(id)
  }, [running, count])
  return running && quietAt !== count
}

/**
 * Which cards of a group a press may cover, and whether its buttons wait (lib/cardBatch.ts joinLock): a card that joins
 * must be on screen for a moment first, so a click aimed at the others never approves it. A group that first shows with
 * several cards (a lone card became a group: this is a new component then) counts all but the first as just arrived.
 */
function useJoinLock(ids: readonly string[]) {
  const arrived = useRef<Map<string, number> | null>(null)
  const now = Date.now()
  if (!arrived.current) arrived.current = new Map(ids.map((id, i) => [id, i > 0 ? now : 0]))
  for (const id of ids) if (!arrived.current.has(id)) arrived.current.set(id, now)
  const here = new Map(ids.map((id) => [id, arrived.current!.get(id)!]))
  const lock = joinLock(here, now)
  const [, tick] = useState(0)
  useEffect(() => {
    if (lock.next === null) return
    const id = setTimeout(() => tick((n) => n + 1), Math.max(0, lock.next - Date.now()))
    return () => clearTimeout(id)
  })
  return { locked: lock.locked, here }
}

/**
 * Several server cards of one kind from one answer as ONE card (web lib/cardBatch.ts; AskUserRequest.batch), or one card
 * that leads in plain words (`batch.item`: a skill to the team). It says what happens to how many, each item on a line
 * (its name, a line about it, a warning it must not hide), the summary once, and one set of buttons; with two or more
 * each item has a tick (an unticked one is sent its card's "no"). Lean items keep their question, paths, names and
 * files behind one "자세히"; the others show their question and details as their own card would.
 */
export function BatchCard({ cards, answerRunning = false }: { cards: (CardLike & { turnId: string })[]; answerRunning?: boolean }) {
  const t = useT()
  const locale = useLocale()
  const answer = useChats((s) => s.answer)
  const name = useId()
  const [ticked, setTicked] = useState<Set<string>>(() => new Set(cards.map((c) => c.request.requestId)))
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const asks = cards.map((c) => c.request).filter((r): r is Extract<typeof r, { kind: 'ask_user' }> => r.kind === 'ask_user')
  const seen = useRef(new Set(cards.map((c) => c.request.requestId)))
  // a card that arrived after the first render is ticked too
  useEffect(() => {
    const fresh = asks.filter((r) => !seen.current.has(r.requestId)).map((r) => r.requestId)
    if (!fresh.length) return
    for (const id of fresh) seen.current.add(id)
    setTicked((p) => new Set([...p, ...fresh]))
  })
  // cards that wait after the answer (no time limit) come one call at a time on an engine that runs writes in order: while
  // the answer still runs, the press waits for the rest, so one press covers them all. A card a call waits on is never held
  const gathering = useCardsGathering(answerRunning && asks.length > 0 && asks.every(gathers), asks.length)
  const { locked: joining, here } = useJoinLock(asks.map((r) => r.requestId))
  const first = asks[0]
  if (!first) return null
  const options = first.options ?? []
  const n = asks.length
  const lean = asks.every((r) => !!r.batch?.item)
  const b = first.batch
  const head = n === 1 ? (b?.one ?? first.question) : (b?.many ? b.many.split('{n}').join(String(n)) : t('ask.batchMany', { n }))
  const summaries = [...new Set(asks.map((r) => (n > 1 ? r.batch?.summaryMany ?? r.batch?.summary : r.batch?.summary)).filter((x): x is string => !!x))]
  const changed = asks.map((r) => changedLine(r.question)).find((x) => !!x) ?? null
  const press = async (v: string) => {
    setBusy(v)
    setError(null)
    try {
      // only the cards on screen long enough, as of this click: one that just joined stays open with its own question
      const { seen } = joinLock(here, Date.now())
      if (v === ALWAYS_CHOICE && seen.size < n) return
      for (const a of pressPlan(cards.filter((c) => seen.has(c.request.requestId)), v, ticked, n === 1)) {
        // a card another press of the same answer closed (an "Always allow" answers its kind): nothing to send
        if (!useChats.getState().requests[a.requestId]) continue
        // (closed meanwhile: an Always on an earlier item answered it on the server)
        try { await answer(a.requestId, { kind: 'ask_user', provenance: TYPED, answer: a.answer }) } catch (e) { if (!isApiError(e, 'conflict')) throw e }
      }
    } catch (e) {
      setError(errorText(e, locale, t('error.network')))
    } finally { setBusy(null) }
  }
  const noValue = options.at(-1)?.value
  const seenNow = joinLock(here, Date.now()).seen
  // nothing seen yet: a press would answer nothing
  const locked = joining || seenNow.size === 0
  // "Always allow" answers every open card of its kind on the server, so it waits until all of them have been seen
  const alwaysWaits = seenNow.size < n
  const noneTicked = n > 1 && ![...ticked].some((id) => seenNow.has(id) && asks.some((r) => r.requestId === id))
  const choice = (o: { label: string; value: string }): Choice => ({ label: o.label, value: o.value, testId: 'ask-choice', busy: busy === o.value, onClick: () => void press(o.value) })
  return (
    <div className="my-3 rounded-2xl border border-warn/40 px-4 py-3" role="group" aria-labelledby={`${name}-q`} data-testid="ask-card" data-origin="server" data-kind="batch" data-count={n}>
      <p className="flex items-center gap-1.5 text-xs font-medium text-warn">
        <ShieldAlert size={14} aria-hidden /> {t('ask.serverTitle')}
      </p>
      {changed && (lean || n > 1) && <p className="mt-1 text-xs text-warn" data-testid="ask-batch-changed">{changed}</p>}
      <p id={`${name}-q`} className="mt-1 whitespace-pre-wrap text-sm font-medium [overflow-wrap:anywhere]" data-testid="ask-batch-head">{lean ? head : n === 1 ? <QuestionText r={first} /> : head}</p>
      <ul className="mt-2 space-y-1.5" data-testid="ask-batch-items">
        {asks.map((r) => {
          const on = ticked.has(r.requestId)
          const body = r.batch?.item ? (
            <span className="min-w-0">
              <span className="font-medium [overflow-wrap:anywhere]" data-testid="ask-batch-name">{r.batch.item}</span>
              {r.batch.about && <span className="block text-xs text-muted [overflow-wrap:anywhere]" data-testid="ask-batch-about">{r.batch.about}</span>}
              {r.batch.warn && <span className="block text-xs text-warn [overflow-wrap:anywhere]" data-testid="ask-batch-warn">{r.batch.warn}</span>}
            </span>
          ) : (
            <span className="min-w-0 flex-1">
              {r.share ? <ShareAskRows ask={r.share} titleId={`${name}-${r.requestId}`} /> : n === 1 ? null : <span className="block whitespace-pre-wrap [overflow-wrap:anywhere]"><QuestionText r={r} /></span>}
              {r.preview && <span className="mt-1.5 block"><SkillPreview p={r.preview} /></span>}
              {!r.share && r.details?.length ? <Details items={r.details} plain full={{ turnId: cards.find((c) => c.request.requestId === r.requestId)!.turnId, requestId: r.requestId }} /> : null}
            </span>
          )
          return (
            <li key={r.requestId} className="text-sm" data-testid="ask-batch-item">
              {n > 1 ? (
                <label className="flex cursor-pointer items-start gap-2">
                  <input type="checkbox" className="mt-1 accent-[var(--c-accent)]" checked={on} disabled={!!busy} onChange={() => setTicked((p) => { const x = new Set(p); if (x.has(r.requestId)) x.delete(r.requestId); else x.add(r.requestId); return x })} data-testid="ask-batch-tick" />
                  {body}
                </label>
              ) : body}
            </li>
          )
        })}
      </ul>
      {summaries.map((x) => <p key={x} className="mt-2 text-sm text-muted" data-testid="ask-batch-summary">{x}</p>)}
      {lean && (
        <div className="mt-2" data-testid="ask-details-hidden">
          <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="touch-hit rounded py-1 text-left text-xs font-medium text-muted underline decoration-line-strong underline-offset-4 hover:text-ink" data-testid="ask-details-toggle">
            {open ? t('ask.foldedHide') : t('ask.foldedShow')}
          </button>
          {open && (
            <div className="mt-1 space-y-3" data-testid="ask-batch-details">
              {asks.map((r) => (
                <div key={r.requestId} className="border-l-2 border-line pl-3">
                  {n > 1 && <p className="text-xs font-medium">{r.batch?.item}</p>}
                  <p className="whitespace-pre-wrap text-xs text-muted [overflow-wrap:anywhere]">{r.question.replace(CHANGED, '')}</p>
                  {r.preview && <div className="mt-1.5"><SkillPreview p={r.preview} /></div>}
                  {r.details?.length ? <DetailsShown items={r.details} plain full={{ turnId: cards.find((c) => c.request.requestId === r.requestId)!.turnId, requestId: r.requestId }} /> : null}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
      {gathering && <p role="status" className="mt-2 text-xs text-muted" data-testid="ask-batch-gathering">{t('ask.batchGathering')}</p>}
      {options.length === 2 ? (
        <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
          {error && <span role="alert" className="mr-auto text-xs text-danger">{error}</span>}
          <Button size="sm" variant="ghost" disabled={!!busy || gathering || locked} busy={busy === options[1]!.value} onClick={() => void press(options[1]!.value)} data-testid="ask-no">{options[1]!.label}</Button>
          <Button size="sm" variant="primary" disabled={!!busy || noneTicked || gathering || locked} busy={busy === options[0]!.value} onClick={() => void press(options[0]!.value)} data-testid="ask-yes">{options[0]!.label}</Button>
        </div>
      ) : (
        <ChoiceRow className="mt-3" busy={!!busy} error={error}
          choices={options.map((o) => ({ ...choice(o), ...(gathering || locked || (alwaysWaits && o.value === ALWAYS_CHOICE) || (noneTicked && o.value !== noValue) ? { onClick: () => {}, disabled: true } : {}) })) as [Choice, Choice, Choice]} />
      )}
      {first.note && <p className="mt-2 text-xs text-muted sm:text-right" data-testid="ask-note">{first.note}</p>}
    </div>
  )
}

/** A server card's question, with the part the server marks (AskUserRequest.placeTip: the wider-audience card's file
 * name) showing the whole place on hover (docs/decisions/20261122-widening-card-wording.md). */
/** The question without a paragraph that only repeats a detail shown under it (the web address card: its address in
 * the question, for apps that show no details, and again in the 주소 block with the marked parts: QA 0.47.1-dev, the
 * address showed twice). A folded detail (`hidden`) is not shown, so the question keeps it. */
export function questionShown(question: string, details?: readonly ConfirmDetail[]): string {
  const shown = (details ?? []).filter((d) => !d.hidden).map((d) => d.text)
  if (!shown.length) return question
  const decode = (p: string) => { try { return decodeURIComponent(p) } catch { return p } }
  const parts = question.split('\n\n')
  const kept = parts.filter((p) => !shown.some((d) => d === p.trim() || d === decode(p.trim())))
  return kept.length && kept.length < parts.length ? kept.join('\n\n') : question
}

function QuestionText({ r }: { r: { question: string; placeTip?: { text: string; title: string }; details?: ConfirmDetail[] } }) {
  const tip = r.placeTip
  const question = questionShown(r.question, r.details)
  const at = tip ? question.indexOf(tip.text) : -1
  if (!tip || at < 0) return <>{question}</>
  return (
    <>
      {question.slice(0, at)}
      <span title={tip.title} className="underline decoration-dotted decoration-1 underline-offset-2" data-testid="ask-place">{tip.text}</span>
      {question.slice(at + tip.text.length)}
    </>
  )
}

/** Three or four choices as buttons (a room's change card, an address, a dev-environment site; a connector card's two
 * "always"), given in the server's order: the main one, "always", the quiet "no", and kept in that order in the page, so the keyboard and a screen reader meet
 * them as a phone shows them: stacked full width, the main one on top (as the skill share card's stacked buttons). On a
 * computer one row in the order of the yes/no card and of every dialog (docs/DESIGN-SYSTEM.md), the row reversed: the
 * "no" first and the main one last, on the right. A failed answer's reason comes after the buttons, under them. */
/** the looks by number of choices: two (no "always": the card offers none) keep the quiet "no"; three: once, always,
 * no; four (a connector card): once, always for this tool, always for the whole connector, no */
const CHOICE_LOOKS = { 2: ['primary', 'ghost'], 3: ['primary', 'secondary', 'ghost'], 4: ['primary', 'secondary', 'secondary', 'ghost'] } as const
/** the three choices, or two when "always" is not offered */
const withAlways = (main: Choice, always: Choice | null, no: Choice): Choice[] => (always ? [main, always, no] : [main, no])
/** one more yes before the no (the no stays last) */
const withAll = (choices: Choice[], all: Choice | null): Choice[] => (all ? [...choices.slice(0, -1), all, choices.at(-1)!] : choices)
function ChoiceRow({ choices, busy, error, className }: { choices: Choice[]; busy: boolean; error: string | null; className?: string }) {
  const looks: readonly ('primary' | 'secondary' | 'ghost')[] = CHOICE_LOOKS[choices.length === 2 ? 2 : choices.length === 4 ? 4 : 3]
  return (
    <div className={className}>
      <div className="flex flex-col gap-2 sm:flex-row-reverse sm:flex-wrap sm:items-center" data-testid="ask-choices">
        {choices.map((c, i) => (
          <Button key={i} size="sm" variant={looks[i] ?? 'secondary'} className="max-sm:w-full" disabled={busy || c.disabled} busy={c.busy} onClick={c.onClick} data-testid={c.testId} data-value={c.value}>
            {c.label}
          </Button>
        ))}
      </div>
      {error && <p role="alert" className="mt-2 text-xs text-danger sm:text-right">{error}</p>}
    </div>
  )
}

/** A new skill's SKILL.md in plain words (QA MAN-052: the card showed only the raw file, "---", "name:", "## Steps"):
 * its description and the titles of its parts, read from the diff (a new file: every line added). null for a change,
 * a rule or a file that is not a skill. */
export function newSkillSummary(p: Pick<SkillWritePreview, 'isNew' | 'skillName' | 'diff'>): { description: string | null; parts: string[] } | null {
  if (!p.isNew || !p.skillName) return null
  const lines = p.diff.split('\n')
  if (!lines[0]?.startsWith('@@')) return null
  const text = lines.slice(1).filter((l) => l.startsWith('+')).map((l) => l.slice(1))
  let i = 0
  let description: string | null = null
  if (text[0]?.trim() === '---') {
    for (i = 1; i < text.length && text[i]!.trim() !== '---'; i++) {
      const m = /^description:\s*(.+)$/.exec(text[i]!.trim())
      if (m) description = m[1]!.replace(/^["']|["']$/g, '').trim() || null
    }
    i++
  }
  const parts = text.slice(i).map((l) => /^#{2,3}\s+(.+)$/.exec(l.trim())?.[1]?.trim()).filter((x): x is string => !!x).slice(0, 8)
  return { description, parts }
}

/** What the AI is about to save under skills/ (team skills and rules every teammate's AI follows): the diff. A new
 * skill first in plain words (what it does, its parts), the file itself one click away. */
function SkillPreview({ p }: { p: SkillWritePreview }) {
  const t = useT()
  const words = useFolderWords()
  const lines = p.diff.split('\n')
  const isDiff = lines[0]?.startsWith('@@')
  const sum = newSkillSummary(p)
  const plain = sum && (sum.description || sum.parts.length) ? sum : null
  return (
    <div className="mb-2 overflow-hidden rounded-lg border border-line" data-testid="skill-preview">
      <div className="flex flex-wrap items-center gap-2 border-b border-line bg-subtle px-3 py-1.5 text-xs">
        {/* the file in words (팀 스킬 › 회의록 › SKILL.md), its path on hover */}
        <span className="min-w-0 flex-1 truncate" title={p.path} data-testid="skill-preview-path">
          {words.path(p.path, ' › ')}
        </span>
        <span className="text-faint">{p.isNew ? t('ask.skillNew') : t('ask.skillChange')}</span>
        {isDiff && (
          <span className="font-mono text-faint" data-testid="skill-preview-count">
            {t('ask.skillLines', { added: p.added, removed: p.removed })}
          </span>
        )}
      </div>
      {plain && (
        <div className="space-y-1 px-3 py-2 text-sm" data-testid="skill-preview-summary">
          {plain.description && <p data-testid="skill-preview-does"><span className="text-muted">{t('ask.skillDoes')}</span> {plain.description}</p>}
          {plain.parts.length > 0 && <p data-testid="skill-preview-parts"><span className="text-muted">{t('ask.skillParts')}</span> {plain.parts.join(' · ')}</p>}
        </div>
      )}
      {isDiff && plain ? (
        <details className="border-t border-line" data-testid="skill-preview-file">
          <summary className="cursor-pointer px-3 py-1.5 text-xs text-muted hover:text-ink">{t('ask.skillShowFile')}</summary>
          <SkillDiff lines={lines} />
        </details>
      ) : isDiff ? (
        <SkillDiff lines={lines} />
      ) : (
        <p className="px-3 py-2 text-xs text-muted">{p.diff}</p>
      )}
      {p.truncated && <p className="border-t border-line px-3 py-1 text-micro text-faint">{t('ask.skillTruncated')}</p>}
      {p.files?.length ? <HeldFiles files={p.files} /> : null}
      {p.problem && <p className="border-t border-line bg-warn-soft px-3 py-1.5 text-xs text-warn" data-testid="skill-preview-problem">{issueText(t, { path: p.path, problem: p.problem })}</p>}
      {/* a skill of the same name at another level the person sees: which one runs (the server's words) */}
      {p.sameName && <p className="border-t border-line bg-warn-soft px-3 py-1.5 text-xs text-warn" data-testid="skill-preview-same-name" data-hidden={p.sameName.hidden || undefined}>{p.sameName.text}</p>}
    </div>
  )
}

/** A new skill's other files that the same card saves (a form, a template; docs/decisions/
 * 20261117-new-skill-files-on-card.md): each by name, size and first lines, its whole text one click away. */
function HeldFiles({ files }: { files: NonNullable<SkillWritePreview['files']> }) {
  const t = useT()
  return (
    <div className="border-t border-line px-3 py-2 text-sm" data-testid="skill-preview-files">
      <p className="text-muted">{t('ask.skillFiles', { count: files.length })}</p>
      <ul className="mt-1 space-y-1">
        {files.map((f) => (
          <li key={f.path} data-testid="skill-preview-held">
            <details>
              <summary className="cursor-pointer">
                <span className="font-medium" title={f.path}>{f.path.split('/').at(-1)}</span>{' '}
                <span className="font-mono text-xs text-faint">{f.size} B</span>
                {f.lines && <span className="block whitespace-pre-wrap pl-4 text-xs text-muted [overflow-wrap:anywhere]">{f.lines}</span>}
              </summary>
              <pre className="scroll-thin mt-1 max-h-64 overflow-auto rounded bg-subtle px-3 py-1 font-mono text-code-sm leading-5 whitespace-pre-wrap [overflow-wrap:anywhere]" data-testid="skill-preview-held-text">{f.text}</pre>
            </details>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** The skill card's diff: added lines green, removed red. */
function SkillDiff({ lines }: { lines: string[] }) {
  return (
    <pre className="scroll-thin max-h-64 overflow-auto px-0 py-1 font-mono text-code-sm leading-5" data-testid="skill-preview-diff">
      {lines.map((l, i) => (
        <div
          key={i}
          className={clsx('px-3 whitespace-pre-wrap [overflow-wrap:anywhere]', l.startsWith('+') ? 'bg-ok-soft text-ok' : l.startsWith('-') ? 'bg-danger-soft text-danger' : l.startsWith('@@') ? 'text-faint' : '')}
        >
          {l || ' '}
        </div>
      ))}
    </pre>
  )
}

/** What a server check is about to let out, every character of it (a connected service's write with where it goes, a
 * scheduled task's instruction and its addresses): scrollable, with its size; long random-looking parts highlighted, in
 * the fields too. `plain` (a yes/no card): no boxes, the fields as name–value lines and the text under its label with a
 * rule beside it. `exact` (a connected service's call, docs/DECISIONS.md "Plain words in errors, cards and steps"): the
 * fields already show every value, so the text (its exact JSON) is one click away, "보내는 내용 그대로 보기". */
function Details(props: { items: ConfirmDetail[]; plain?: boolean; full?: FullAt | null }) {
  // a connector card whose question already says what happens in plain words (`hidden`: the code, the parameters, an
  // id): everything behind one "자세히" (the owner: "코드를 보여주면 뭐 어케 하라는거냐"; users are not developers)
  const t = useT()
  const [open, setOpen] = useState(false)
  if (!props.items.length || !props.items.every((d) => d.hidden)) return <DetailsShown {...props} />
  return (
    <div className="mt-2" data-testid="ask-details-hidden">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="touch-hit rounded py-1 text-left text-xs font-medium text-muted underline-offset-2 hover:text-ink hover:underline" data-testid="ask-details-toggle">
        {open ? t('ask.foldedHide') : t('ask.foldedShow')}
      </button>
      {open && <DetailsShown {...props} />}
    </div>
  )
}

/** A detail as the card opens it (lib/cardPayload.ts): a service call's JSON (`callJson`, the server's own) folds when it
 * reads back into plain lines. Everything else is as the server sent it. */
const byShape = (d: ConfirmDetail): ConfirmDetail => {
  if (!d.callJson || !d.text || d.folded || d.exact || d.fullChars || d.alerts?.length) return d
  return isPayload(d.text) && payloadLines(d.text, (d.fields ?? []).map((f) => f.value)) !== null ? { ...d, folded: true } : d
}

/** A field's value as the card shows it: an ISO date or time in the person's words (lib/format.ts formatCardTime: the
 * time written, its offset kept, QA: "2026-11-27T15:00:00" on a Calendar card), anything else as sent. A value with a
 * mark in it stays as sent, so the highlight finds it. The exact JSON behind the card is unchanged. */
const shownValue = (v: string, locale: Locale, marks?: string[]) => (marks?.some((m) => m && v.includes(m)) ? v : formatCardTime(v, locale) ?? v)

function DetailsShown({ items: raw, plain, full }: { items: ConfirmDetail[]; plain?: boolean; full?: FullAt | null }) {
  const t = useT()
  const locale = useLocale()
  const items = raw.map(byShape)
  if (plain)
    return (
      <div className="mt-2.5 space-y-2.5" data-testid="ask-details">
        {items.map((d, i) => (
          <div key={i} className="space-y-1.5 text-sm" data-testid="ask-detail">
            {d.fields?.length ? (
              <div role="group" aria-label={d.label} data-testid="ask-detail-fields">
                {/* the names' column as wide as the longest one ("파일", "고칠 수 있게 돼요"), at least 3.5rem and at most
                    40%: a long name wraps and never squeezes the values off the card; marks show in names too */}
                <dl className="grid grid-cols-[fit-content(40%)_minmax(0,1fr)] gap-x-3 gap-y-1">
                  {d.fields.map((f, j) => (
                    <div key={j} className="contents">
                      <dt className="min-w-14 text-faint [overflow-wrap:anywhere]"><Marked text={f.name} marks={d.marks} /></dt>
                      {/* a long value scrolls in place, so the next name stays near; the marks are highlighted here too */}
                      {d.callJson && foldsField(f) ? (
                        <dd className="min-w-0" data-testid="ask-detail-value"><FoldedValue f={f} marks={d.marks} /></dd>
                      ) : f.code ? (
                        <dd className="min-w-0" data-testid="ask-detail-value"><CodeValue text={f.value} label={f.name} marks={d.marks} /></dd>
                      ) : (
                        <dd className={clsx('min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]', f.value.length > 600 && 'scroll-thin max-h-48 overflow-auto')} tabIndex={f.value.length > 600 ? 0 : undefined} data-testid="ask-detail-value">
                          <Marked text={shownValue(f.value, locale, d.marks)} marks={d.marks} />
                        </dd>
                      )}
                    </div>
                  ))}
                </dl>
              </div>
            ) : null}
            {d.open?.length ? <OpenList d={d} /> : d.text && (
              <Folded d={d} plain>
              <Exact d={d} plain>
                <div>
                  <p className="flex items-baseline gap-2 text-xs text-faint">
                    <span className="min-w-0 flex-1">{d.label}</span>
                    {!d.noSize && !d.markdown && <span data-testid="ask-detail-size">{t('ask.detailSize', { n: d.fullChars ?? d.text.length })}</span>}
                  </p>
                  <div className="mt-1 border-l-2 border-line">
                    <DetailText d={d} plain full={full && { ...full, index: i }} />
                  </div>
                </div>
              </Exact>
              </Folded>
            )}
          </div>
        ))}
      </div>
    )
  return (
    <div className="mb-2 space-y-2" data-testid="ask-details">
      {items.map((d, i) => (
        <div key={i} className="overflow-hidden rounded-lg border border-line" data-testid="ask-detail">
          <div className="flex flex-wrap items-center gap-2 border-b border-line bg-subtle px-3 py-1.5 text-xs">
            <span className="min-w-0 flex-1 font-medium">{d.label}</span>
            {d.text && !d.noSize && !d.markdown && (
              <span className="text-faint" data-testid="ask-detail-size">
                {t('ask.detailSize', { n: d.fullChars ?? d.text.length })}
              </span>
            )}
          </div>
          {d.fields?.length ? (
            <div
              className={clsx('scroll-thin max-h-40 space-y-0.5 overflow-auto px-3 py-1.5 font-mono text-xs', d.text && 'border-b border-line')}
              role="group"
              aria-label={d.label}
              tabIndex={0}
              data-testid="ask-detail-fields"
            >
              {d.fields.map((f, j) => (
                <div key={j} className="flex gap-3">
                  <span className="max-w-[40%] shrink-0 text-faint [overflow-wrap:anywhere]"><Marked text={f.name} marks={d.marks} /></span>
                  {d.callJson && foldsField(f) ? (
                    <span className="min-w-0 flex-1" data-testid="ask-detail-value"><FoldedValue f={f} marks={d.marks} /></span>
                  ) : f.code ? (
                    <span className="min-w-0 flex-1" data-testid="ask-detail-value"><CodeValue text={f.value} label={f.name} marks={d.marks} /></span>
                  ) : (
                    <span className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]" data-testid="ask-detail-value"><Marked text={shownValue(f.value, locale, d.marks)} marks={d.marks} /></span>
                  )}
                </div>
              ))}
            </div>
          ) : null}
          {/* a detail of named fields only (a room change card's rename: the file and its new name) has no text */}
          {d.open?.length ? <OpenList d={d} /> : d.text && <Folded d={d}><Exact d={d}><DetailText d={d} full={full && { ...full, index: i }} /></Exact></Folded>}
        </div>
      ))}
    </div>
  )
}

/** A detail's files by name and size, each opened on request in the file viewer (ConfirmDetail.open: a skill's files;
 * the card never carries their whole text). */
function OpenList({ d }: { d: ConfirmDetail }) {
  const t = useT()
  const locale = useLocale()
  return (
    <div>
      <p className="text-xs text-faint">{d.label}</p>
      <ul className="scroll-thin mt-1 max-h-64 space-y-0.5 overflow-auto border-l-2 border-line pl-3" data-testid="ask-detail-open">
        {d.open!.map((f) => (
          <li key={f.path} className="flex items-baseline gap-2 text-xs">
            <button type="button" className="min-w-0 truncate text-left text-accent-text hover:underline" title={f.path} onClick={() => openTeamFile(f.path)} data-testid="ask-detail-open-file">
              {f.path.split('/').at(-1)}
            </button>
            <span className="shrink-0 font-mono text-faint">{formatSize(f.size, locale)}</span>
            <span className="sr-only">{t('ask.batchOpen')}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** A script as it runs (a field with `code`: a declared CLI's stdin), in a code block: every space, tab and line as sent,
 * never wrapped or trimmed (a long line scrolls sideways); the marks highlighted as in any value. */
function CodeValue({ text, label, marks }: { text: string; label: string; marks?: string[] }) {
  return (
    <pre className="scroll-thin max-h-64 overflow-auto rounded bg-subtle px-2 py-1 font-mono text-code-sm leading-5 whitespace-pre [tab-size:4]" tabIndex={0} aria-label={label} data-testid="ask-detail-code">
      <Marked text={text} marks={marks} />
    </pre>
  )
}

/** What stays in view of a folded payload: its short values, every destination, and its long random-looking parts. */
function PayloadKeeps({ text, marks, known }: { text: string; marks?: string[]; known?: string[] }) {
  const t = useT()
  const lines = payloadLines(text, known) ?? destinations(text)
  const here = (marks ?? []).filter((m) => text.includes(m))
  if (!lines.length && !here.length) return null
  return (
    <div className="mt-1 space-y-1 text-xs" data-testid="ask-payload-keeps">
      {lines.length > 0 && (
        <div data-testid="ask-payload-lines">
          <p className="text-faint">{t('ask.payloadGoesTo')}</p>
          <p className="scroll-thin max-h-24 overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere]" tabIndex={0}>{lines.join('\n')}</p>
        </div>
      )}
      {here.length > 0 && (
        <div data-testid="ask-payload-marks">
          <p className="text-faint">{t('ask.payloadMarks')}</p>
          <p className="scroll-thin max-h-24 overflow-auto font-mono [overflow-wrap:anywhere]" tabIndex={0}><Marked text={here.join('\n')} marks={here} /></p>
        </div>
      )}
    </div>
  )
}

/** A field's value that is code or a payload: its size, what must stay in view, the value behind "자세히". */
function FoldedValue({ f, marks }: { f: { name: string; value: string; code?: true }; marks?: string[] }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  return (
    <div>
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="touch-hit rounded py-0.5 text-left text-xs font-medium text-muted underline-offset-2 hover:text-ink hover:underline" data-testid="ask-field-folded">
        {open ? t('ask.foldedHide') : <>{t('ask.foldedShow')} <span className="font-normal text-faint">{t('ask.detailSize', { n: f.value.length })}</span></>}
      </button>
      {open ? <CodeValue text={f.value} label={f.name} marks={marks} /> : <PayloadKeeps text={f.value} marks={marks} />}
    </div>
  )
}

/** A detail's text that is code, a payload or a file's content (`folded`, or by its shape: byShape) behind "자세히": its
 * label, size and one plain line while closed. Where it goes and any highlighted part stay in view (PayloadKeeps). Red
 * alert lines and a text formatted for reading (markdown) stay open. */
function Folded({ d, plain, children }: { d: ConfirmDetail; plain?: boolean; children: ReactNode }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  // (the server's own fold of code stays open with marks; a call's JSON shows them below)
  if (!d.folded || d.markdown || d.alerts?.length || (d.marks?.length && !d.callJson)) return <>{children}</>
  const known = (d.fields ?? []).map((f) => f.value)
  return (
    <div className={plain ? undefined : clsx('border-t border-line', !open && 'px-3 pb-1.5')}>
      {plain && !open && <p className="text-xs text-faint" data-testid="ask-detail-folded-label">{d.label}</p>}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className={clsx('flex items-baseline gap-2 text-left text-xs font-medium text-muted hover:text-ink', plain ? 'touch-hit rounded py-1 underline-offset-2 hover:underline' : open ? 'w-full px-3 py-1.5 hover:bg-hover' : 'w-full py-1.5')}
        data-testid="ask-detail-folded"
      >
        <span>{open ? t('ask.foldedHide') : t('ask.foldedShow')}</span>
        {!open && !d.noSize && <span className="font-normal text-faint">{t('ask.detailSize', { n: d.fullChars ?? d.text.length })}</span>}
      </button>
      {!open && <PayloadKeeps text={d.text} marks={d.marks} known={known} />}
      {open && <div className={plain ? 'mt-1' : 'border-t border-line'}>{children}</div>}
    </div>
  )
}

/** A detail's text as it is, behind "보내는 내용 그대로 보기" when the fields above show every value of it (`exact`), with
 * its size on the button while closed; else as it is. Open, it shows what it shows today (its label, size and marks). */
function Exact({ d, plain, children }: { d: ConfirmDetail; plain?: boolean; children: ReactNode }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  if (!d.exact) return <>{children}</>
  return (
    <div className={plain ? undefined : 'border-t border-line'}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className={clsx('flex items-baseline gap-2 text-left text-xs font-medium text-muted hover:text-ink', plain ? 'rounded py-1 underline-offset-2 hover:underline' : 'w-full px-3 py-1.5 hover:bg-hover')}
        data-testid="ask-detail-exact"
      >
        <span>{open ? t('ask.exactHide') : t('ask.exactShow')}</span>
        {/* open, the size shows beside the text's label (once) */}
        {!open && !d.noSize && <span className="font-normal text-faint">{t('ask.detailSize', { n: d.fullChars ?? d.text.length })}</span>}
      </button>
      {open && <div className={plain ? 'mt-1' : 'border-t border-line'}>{children}</div>}
    </div>
  )
}

/** A detail's text: all of it, or with `collapsedAt` its start and the rest one click away (a room change card's
 * preview of what a call writes; the size above always counts all of it). `markdown` (a message as the room will show
 * it: post_to_room's card) is formatted with the chat's renderer, in the same scrolling box. */
function DetailText({ d, plain, full }: { d: ConfirmDetail; plain?: boolean; full?: (FullAt & { index: number }) | null }) {
  const t = useT()
  const locale = useLocale()
  const [open, setOpen] = useState(false)
  /** the whole text of a detail the card carries only the start of (fullChars), read when "Show all" is pressed */
  const [whole, setWhole] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const more = !!d.fullChars && d.fullChars > d.text.length
  const long = (d.collapsedAt !== undefined && d.text.length > d.collapsedAt) || more
  const all = whole ?? d.text
  const text = long && !open ? `${d.text.slice(0, d.collapsedAt ?? d.text.length).trimEnd()}…` : more && !whole ? `${all}…` : all
  const toggle = async () => {
    if (open || !more || whole !== null || !full) { setOpen((v) => !v); return }
    setLoading(true)
    try {
      const r = await api.call(API.turnRequestDetail, { params: { id: full.turnId, requestId: full.requestId, index: String(full.index) } })
      setWhole(r.text)
      setOpen(true)
    } catch (e) { toast({ level: 'error', text: errorText(e, locale, t('error.network')) }) } finally { setLoading(false) }
  }
  return (
    <>
      {d.markdown ? (
        <div className={clsx('scroll-thin max-h-64 overflow-auto', plain ? 'py-0.5 pl-3' : 'px-3 py-2')} tabIndex={0} aria-label={d.label} data-testid="ask-detail-text" data-format="markdown">
          <Markdown text={text} size="small" />
        </div>
      ) : (
        <pre
          className={clsx('scroll-thin max-h-64 overflow-auto font-mono text-code-sm leading-5 whitespace-pre-wrap [overflow-wrap:anywhere]', plain ? 'py-0.5 pl-3' : 'px-3 py-2')}
          tabIndex={0}
          aria-label={d.label}
          data-testid="ask-detail-text"
        >
          <Marked text={text} marks={d.marks} alerts={d.alerts} />
        </pre>
      )}
      {/* the card carries only the start: it says so, with the whole size, before anyone opens it */}
      {more && !whole && <p className={clsx('text-xs text-muted', plain ? 'mt-1 ml-3' : 'border-t border-line px-3 py-1.5')} data-testid="ask-detail-partial">{t('ask.detailPartial', { shown: (open ? d.text.length : Math.min(d.collapsedAt ?? d.text.length, d.text.length)).toLocaleString(locale), n: d.fullChars!.toLocaleString(locale) })}</p>}
      {long && (
        <button
          type="button"
          onClick={() => void toggle()}
          disabled={loading}
          aria-expanded={open}
          className={clsx('block text-left text-xs font-medium text-muted hover:text-ink', plain ? 'mt-1 ml-3 rounded px-0 py-1 underline-offset-2 hover:underline' : 'w-full border-t border-line px-3 py-1.5 hover:bg-hover')}
          data-testid="ask-detail-more"
        >
          {open ? t('ask.detailLess') : t('ask.detailAll')}
        </button>
      )}
    </>
  )
}

/** The text with the server's marks (long random-looking parts) highlighted, and its alert lines in red with their
 * note (a name not in the person's own messages, on the AI's members card). */
function Marked({ text, marks, alerts }: { text: string; marks?: string[]; alerts?: ConfirmDetail['alerts'] }) {
  if (alerts?.length) {
    const note = new Map(alerts.map((a) => [a.text, a.note]))
    const lines = text.split('\n')
    return (
      <>
        {lines.map((l, i) => {
          const n = note.get(l)
          return (
            <span key={i}>
              {n === undefined ? <Marked text={l} marks={marks} /> : (
                <>
                  <span className="font-medium text-danger" data-testid="ask-detail-alert">{l}</span>
                  {/* the note in the card's own type, one step smaller (the line around it is monospace) */}
                  <span className="ml-2 inline-block rounded bg-danger-soft px-1.5 font-sans text-xs font-medium text-danger" data-testid="ask-detail-alert-note">{n}</span>
                </>
              )}
              {i < lines.length - 1 ? '\n' : ''}
            </span>
          )
        })}
      </>
    )
  }
  const list = [...new Set((marks ?? []).filter((m) => m.length >= 8))].slice(0, 50)
  if (!list.length) return <>{text}</>
  const re = new RegExp(list.map((m) => m.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g')
  const parts: { s: string; mark: boolean }[] = []
  let at = 0
  for (const m of text.matchAll(re)) {
    if (m.index > at) parts.push({ s: text.slice(at, m.index), mark: false })
    parts.push({ s: m[0], mark: true })
    at = m.index + m[0].length
  }
  if (at < text.length) parts.push({ s: text.slice(at), mark: false })
  return (
    <>
      {parts.map((p, i) =>
        p.mark ? (
          <mark key={i} className="rounded-sm bg-warn-soft text-warn" data-testid="ask-detail-mark">
            {p.s}
          </mark>
        ) : (
          p.s
        ),
      )}
    </>
  )
}

/** After the card's "Allow all websites": read Me again (the server sets the switch as the card closes) and say it is on
 * only when it is, with where to turn it off on this screen: a phone has no Browser row, the switch is a part of
 * 트리나에게 허용한 것 there (SettingsDialog.tsx PHONE_FOLDED), and Open lands on it either way. */
async function toastWhenOn(t: ReturnType<typeof useT>) {
  for (const wait of [300, 1000, 3000]) {
    await new Promise((r) => setTimeout(r, wait))
    await useSession.getState().refreshMe().catch(() => {})
    const st = useSession.getState().status
    if (st.kind === 'signed-in' && st.me.user.webAllowAll === true) {
      const place = t(isPhone() ? (PRODUCT_NAMED_AFTER_AI ? 'settings.allowances' : 'settings.allowancesAi') : 'settings.browser')
      toast({ level: 'success', text: t('settings.browser.allOnFromCard', { place }), action: { label: t('settings.browser.open'), run: () => navigateTo('/settings/browser') } })
      return
    }
  }
}
