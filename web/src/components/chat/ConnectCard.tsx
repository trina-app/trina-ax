// connect_service: the AI filled in a connection to a service (or Google Drive) and the person finishes it here
// (docs/INTEGRATIONS.md "Connecting from a chat"). Nothing is connected until the person presses this card's button.
// The AI chose the address, so where it connects is the card's main line (the host, then the full address and what kind
// of connection it is, with the header a key goes in), with a caution when no word of the name is in the host; the
// title shows the whole name. An HTTP API's usage notes, which are saved with the connection and given to the AI in
// later chats, are shown in full (read-only, scrolling) before the person connects.
// By case (lib/connectCard.ts): paste a key into the password box (sealed in this browser, lib/seal.ts, and sent only
// to POST /api/turns/:id/connect; the box says where it goes and that the AI never sees it), sign in at the service
// (a window reserved during the click, like Settings > External services: useSignIn), connect with nothing to give,
// or the Google Drive flow of Settings (useDriveFlow; in the phone app, as there, one line to connect on a computer).
// A team connection: who may use it, just the admin or everyone.
// Google for an owner or admin (`teamOffer`, #253): Connect for the team opens the very dialog of Admin › Connected apps
// and the welcome tools step (integrations/GoogleTeam.tsx: a shared Drive, or the team's shared Google account), beside
// the person's own Drive sign-in; for Gmail, Calendar, Docs or Sheets (google_app) their own Connect (or Reconnect, for
// one whose sign-in stopped working) starts Google's sign-in right here, the same steps as on its page in Settings ›
// Connectors (useGoogleAppSignIn), and the card finishes once Google is done (audit 2026-12-02 #5: the button only
// opened that page, where the person pressed Connect a second time). Not in the phone app (no Google sign-in there).
// Members never get these cards' team way: a member's Gmail, Calendar, Docs or Sheets card has only "Connect my Gmail"
// (QA TC-8034). In the phone app, where Google cannot sign in, the card says to connect on a computer and "I've connected
// it" finishes it afterwards.
// "Not now" skips. A failed check keeps the card and the box for another key. The card closes when the server sends
// turn.request.closed, and right away here after a connected or skipped answer. Never answered from the message box.
// Trust (lib/connectCard.ts cardTrust): a service in the app's list at exactly its official address says so; any other
// address gets one warning with the host in bold: that it is not in the app's list and to check it against the
// service's official docs (docs/decisions/20261124-connect-card-unlisted.md), and it can still be connected. One that
// calls itself a listed service (a self-hosted edition, a made-up address) is named by its host, never by the listed
// name, and its warning names that service's official host instead. An admin's template and a reconnect card (a
// connection the person already has, which it fixes) get no such warning.
import clsx from 'clsx'
import { BadgeCheck, ExternalLink, Globe, Lock, LogIn, Plug, TriangleAlert } from 'lucide-react'
import { useId, useState } from 'react'
import type { GoogleAppId } from '@mycel/shared/api'
import { adminAllowsDomains } from '@mycel/shared'
import type { TurnConnectResult } from '@mycel/shared/api'
import { errorText, isApiError } from '../../lib/api'
import { cardTrust, connectCase, notOfficialOf, connectWithKey, connectWithoutKey, finishConnect, hostOffName, skipConnect, type ConnectAccess, type ConnectServiceRequest } from '../../lib/connectCard'
import { builtInName, lineKey, signInFailedKey, type BuiltInId } from '../../lib/googleApps'
import { signInReturnHost } from '../../lib/integrations'
import { mobileApp } from '../../lib/mobile'
import { canSeal } from '../../lib/seal'
import { useLocale, useT } from '../../i18n'
import { toast } from '../../store/ui'
import { reserveSignInWindow, useSignIn } from '../integrations/IntegrationRow'
import { DriveFlowPanel, useDriveFlow } from '../settings/DriveConnection'
import { CopySignInLink } from '../integrations/CopySignInLink'
import { GoogleTeamDialog, googleTeamOn, useGoogleTeam } from '../integrations/GoogleTeam'
import { useMe } from '../../store/session'
import { canManage } from '../../lib/stepUp'
import { SignInSteps, useGoogleAppSignIn } from '../integrations/GoogleAppConnector'
import { Badge, Button, ErrorNote, LinkButton, inputCls } from '../ui'
import ProgramConnectCard from './ProgramConnectCard'

type Busy = 'connect' | 'done' | 'skip' | null

/** A paste card (programs the person pasted) is its own card (ProgramConnectCard); every other case is below. */
export default function ConnectCard({ request }: { request: ConnectServiceRequest }) {
  return request.target === 'program' && request.program ? <ProgramConnectCard request={request} /> : <ServiceConnectCard request={request} />
}

function ServiceConnectCard({ request: r }: { request: ConnectServiceRequest }) {
  const t = useT()
  const locale = useLocale()
  const id = useId()
  const [key, setKey] = useState('')
  const [access, setAccess] = useState<ConnectAccess>('me')
  const [busy, setBusy] = useState<Busy>(null)
  /** a network or server error of the last button */
  const [error, setError] = useState<string | null>(null)
  /** the server's check failed (state retry): why, in words a person can act on */
  const [lastError, setLastError] = useState<string | null>(null)
  /** a key change whose new key could not be checked: nothing was saved; the person may save it anyway */
  const [unchecked, setUnchecked] = useState(false)
  /** added, now to sign in at the service (also when the server finds a sign-in the AI did not expect) */
  const [signInId, setSignInId] = useState<string | null>(null)
  /** signed in / Drive connected but telling the server failed: offer it again */
  const [doneFailed, setDoneFailed] = useState(false)
  const signIn = useSignIn(() => void finish())
  // google_app: the person's own Google sign-in for the app, on the card (any app id when the card is another kind: the
  // hook is always called, and started only from a google_app card's button)
  const gapp = useGoogleAppSignIn((r.googleApp ?? 'gmail') as GoogleAppId, () => void finish())
  const drive = useDriveFlow((c) => {
    if (c.status === 'connected') void finish()
  })
  const kase = signInId ? 'sign_in' : connectCase(r)
  const service = r.service
  const host = service?.host ?? ''
  const team = r.scope === 'team' && r.target === 'service'
  const trust = cardTrust(r)
  /** the name the card uses: an unknown service that calls itself a listed one is named by its host */
  const name = trust.kind === 'unlisted' || trust.kind === 'template' ? trust.display : r.name
  /** the listed service this card's name claims at an address that is not its own (lib/connectCard.ts notOfficialOf) */
  const notOff = notOfficialOf(r, trust)
  /** the page where the person gets the key, else a help page about it (the server kept each only on the service's own
   * site; the label says which, never "the key page" for a help page): its host in bold */
  const keyPage = (() => {
    const raw = r.keyPage ?? r.keyHelp
    try { const u = raw ? new URL(raw) : null; return u && u.protocol === 'https:' ? { href: u.href, host: u.host, path: u.pathname === '/' ? '' : u.pathname, help: !r.keyPage } : null } catch { return null }
  })()
  const phone = !!mobileApp()
  const secure = canSeal()
  const flow = signIn.state
  const working = busy !== null || gapp.busy || (!!flow && ['starting', 'pending', 'exchanging'].includes(flow.state))
  /** the Google tool of a google_drive or google_app card, and whether it offers Connect for the team */
  const googleId: BuiltInId | null = r.target === 'google_drive' ? 'google-drive' : r.target === 'google_app' && r.googleApp ? r.googleApp : null
  // the team way reads and writes admin endpoints: only for a sign-in that may manage now (lib/stepUp.ts); an owner or
  // admin who has not confirmed it's them sees their own way alone (Admin asks them to confirm)
  const manage = canManage(useMe())
  const teamWay = !!googleId && !!r.teamOffer && !phone && manage

  const outcome = (res: TurnConnectResult | null) => {
    if (!res) return
    if (res.state === 'connected') toast({ level: 'success', text: t('connect.done', { name }) })
    // saved, its quick check got no clear answer: never "could not connect"; the AI checks it with a real call next
    else if (res.state === 'unconfirmed') toast({ level: 'info', text: t('connect.saved', { name }) })
    else if (res.state === 'retry') { setLastError(res.lastError || t('connect.failed')); setUnchecked(!!res.unchecked) }
    else if (res.state === 'sign_in') {
      // to sign in at the service (next click); after a sign-in that did not take, the server says why
      if (res.integrationId) setSignInId(res.integrationId)
      if (res.lastError || !res.integrationId) setLastError(res.lastError || t('integrations.signIn.failed'))
    }
  }
  const run = async (what: Exclude<Busy, null>, call: () => Promise<TurnConnectResult | null>) => {
    setBusy(what)
    setError(null)
    setLastError(null)
    try {
      outcome(await call())
      return true
    } catch (e) {
      setError(errorText(e, locale, t('error.network')))
      return false
    } finally {
      setBusy(null)
    }
  }

  const connectKey = async (saveAnyway = false) => {
    if (!key.trim() || !secure || working) return
    try {
      setBusy('connect')
      setError(null)
      setLastError(null)
      setUnchecked(false)
      const res = await connectWithKey(r, key, access, saveAnyway)
      // the server has the key now: it is not kept here. A refused key stays in this password box, so one missed
      // character can be fixed without pasting again
      if (res?.state !== 'retry') setKey('')
      outcome(res)
    } catch (e) {
      // the server refused it: this key is done with. On a network failure it stays for another try.
      if (isApiError(e)) setKey('')
      setError(errorText(e, locale, t('error.network')))
    } finally {
      setBusy(null)
    }
  }
  /** in the click: the window first (opened later it would be blocked), then add the connection and sign in */
  const startSignIn = async () => {
    if (working) return
    if (signInId) return void signIn.start(signInId)
    const win = reserveSignInWindow()
    setBusy('connect')
    setError(null)
    setLastError(null)
    try {
      const res = await connectWithoutKey(r, access)
      if (res?.state === 'sign_in' && res.integrationId) {
        setSignInId(res.integrationId)
        void signIn.start(res.integrationId, win)
        return
      }
      win?.close()
      outcome(res)
    } catch (e) {
      win?.close()
      setError(errorText(e, locale, t('error.network')))
    } finally {
      setBusy(null)
    }
  }
  const finish = async () => {
    setDoneFailed(false)
    if (!(await run('done', () => finishConnect(r)))) setDoneFailed(true)
  }
  const skip = () => {
    signIn.cancel()
    if (drive.inProgress) void drive.cancel()
    if (gapp.inProgress) void gapp.cancel()
    void run('skip', () => skipConnect(r))
  }

  const teamConnect = teamWay && googleId && !drive.inProgress && (
    <TeamConnect id={googleId} primary={kase === 'google_app' && !gapp.inProgress} disabled={working} onConnected={() => void finish()} />
  )
  const primary = doneFailed ? (
    <Button size="sm" variant="primary" busy={busy === 'done'} onClick={() => void finish()} data-testid="connect-finish">
      {t('common.retry')}
    </Button>
  ) : kase === 'key' ? (
    <Button size="sm" variant="primary" type="submit" disabled={!key.trim() || !secure || working} busy={busy === 'connect'} data-testid="connect-submit">
      {t('connect.connect')}
    </Button>
  ) : kase === 'sign_in' ? (
    !phone &&
    !flow && (
      <Button size="sm" variant="primary" className="min-w-0 max-w-full" disabled={working} busy={busy === 'connect'} onClick={() => void startSignIn()} data-testid="connect-sign-in">
        <LogIn size={14} aria-hidden /> <span className="truncate">{t('connect.signIn', { name })}</span>
      </Button>
    )
  ) : kase === 'google_drive' ? (
    // the phone app: no Google sign-in here, as on Settings › Connectors › Google Drive (QA TC-262, TC-2977)
    !phone && !drive.inProgress && (
      <Button size="sm" variant="primary" busy={drive.busy} disabled={working} onClick={() => void drive.start()} data-testid="connect-drive">
        {t('drive.connect')}
      </Button>
    )
  ) : kase === 'google_app' ? (
    phone ? (
      <Button size="sm" variant="primary" busy={busy === 'done'} disabled={working} onClick={() => void finish()} data-testid="connect-own-done">
        {t('connect.ownDone')}
      </Button>
    ) : r.googleApp && !gapp.inProgress && (
      // Google's sign-in starts in the click (its window is reserved then), the same as Connect on the app's page
      <Button size="sm" variant={teamWay ? 'secondary' : 'primary'} busy={gapp.busy} disabled={working} onClick={() => void gapp.start()} data-testid="connect-own">
        {r.reconnect ? t('drive.reconnect') : r.teamOffer ? t('connect.ownConnect') : t('connect.ownConnectApp', { name })}
      </Button>
    )
  ) : (
    <Button size="sm" variant="primary" disabled={working} busy={busy === 'connect'} onClick={() => void run('connect', () => connectWithoutKey(r, access))} data-testid="connect-submit">
      {t('connect.connect')}
    </Button>
  )

  return (
    <form
      className="my-3 overflow-hidden rounded-2xl border border-line"
      aria-labelledby={`${id}-title`}
      data-testid="connect-card"
      data-case={kase}
      data-reconnect={r.reconnect ? 'yes' : undefined}
      onSubmit={(e) => {
        e.preventDefault()
        if (kase === 'key') void connectKey()
      }}
    >
      <div className="flex items-start gap-2 bg-subtle px-4 py-2.5 text-sm font-semibold">
        <Plug size={16} className="mt-0.5 shrink-0 text-accent-text" aria-hidden />
        {/* the whole name, on more lines when it is long: it is what the person checks against the address */}
        <span id={`${id}-title`} className="min-w-0 flex-1 [overflow-wrap:anywhere]" data-testid="connect-title">
          {r.reconnect
            ? t(kase === 'key' ? 'connect.reconnectKeyTitle' : 'connect.reconnectTitle', { name })
            : r.template
              ? t(kase === 'sign_in' ? 'connect.templateTitleSignIn' : 'connect.templateTitle', { name })
              : t('connect.title', { name })}
        </span>
        {team && <Badge tone="accent">{t('connect.team')}</Badge>}
        {r.template && <Badge tone="accent">{t('connect.fromTeam')}</Badge>}
      </div>
      <div className="space-y-3 px-4 pt-3 pb-3 text-sm">
        {/* the server's line on why it asks (a chat that read a room: this card stands in for the room card) */}
        {r.lead && <p className="text-muted [overflow-wrap:anywhere]" data-testid="connect-lead">{r.lead}</p>}
        {service && (
          <div data-testid="connect-address">
            <p className="flex items-start gap-1.5 font-semibold text-ink" data-testid="connect-host">
              <Globe size={14} className="mt-0.5 shrink-0 text-muted" aria-hidden />
              <span className="min-w-0 [overflow-wrap:anywhere]">{host}</span>
            </p>
            {/* the whole address: a long one scrolls, never cut */}
            <p className="scroll-thin mt-0.5 max-h-16 overflow-y-auto font-mono text-xs text-faint [overflow-wrap:anywhere]" data-testid="connect-url">
              {service.url}
            </p>
            {/* where a key goes when it is not "Authorization: Bearer" (no "MCP server / API" line: words a person cannot
                check, docs/decisions/20261129-connect-for-non-developers.md) */}
            {service.auth === 'header' && service.authHeader && (
              <p className="mt-0.5 text-xs text-muted [overflow-wrap:anywhere]" data-testid="connect-kind">{t('connect.headerKey', { header: service.authHeader })}</p>
            )}
            {trust.kind === 'official' && (
              <p className="mt-1.5 flex items-start gap-1.5 text-xs text-muted" data-testid="connect-official">
                <BadgeCheck size={12} className="mt-0.5 shrink-0 text-accent-text" aria-hidden />
                <span className="min-w-0 [overflow-wrap:anywhere]">{t('connect.official', { name: trust.service.name })}</span>
              </p>
            )}
            {trust.kind === 'template' && hostOffName(name, host) && (
              <p className="mt-1.5 flex items-start gap-1.5 text-xs text-warn" data-testid="connect-host-caution">
                <TriangleAlert size={12} className="mt-0.5 shrink-0" aria-hidden />
                <span className="min-w-0 [overflow-wrap:anywhere]">{t('connect.hostCaution', { name })}</span>
              </p>
            )}
          </div>
        )}
        {/* an address not in the app's list: the person is the only check that it belongs to the service, against the
            service's own docs (owner decision 2026-11-24); one line, and Connect stays */}
        {/* the AI named a listed service at another address: say plainly whose address this is not, and which one is */}
        {notOff ? (
          <p role="note" className="flex items-start gap-2 rounded-lg bg-warn-soft px-3 py-2 text-xs text-warn" data-testid="connect-not-official">
            <TriangleAlert size={14} className="mt-0.5 shrink-0" aria-hidden />
            <span className="min-w-0 [overflow-wrap:anywhere]">
              <strong className="font-semibold">{host}</strong> · {t('connect.notOfficial', { name: notOff.name, official: notOff.host })}
            </span>
          </p>
        ) : trust.kind === 'unlisted' && (
          <p role="note" className="flex items-start gap-2 rounded-lg bg-warn-soft px-3 py-2 text-xs text-warn" data-testid="connect-unlisted">
            <TriangleAlert size={14} className="mt-0.5 shrink-0" aria-hidden />
            <span className="min-w-0 [overflow-wrap:anywhere]">
              <strong className="font-semibold">{host}</strong> · {t('connect.unlisted')}
            </span>
          </p>
        )}
        {r.reconnect && (
          <p className="text-muted [overflow-wrap:anywhere]" data-testid="connect-reconnect-note">
            {t(r.replaceKey && kase === 'key' ? 'connect.replaceKeyNote' : kase === 'key' ? 'connect.reconnectKeyNote' : 'connect.reconnectNote', { name })}
          </p>
        )}
        {/* an admin's template: the address and sign-in are the team's; the key or account is the person's own, used only in their chats */}
        {r.template && !r.reconnect && (
          <p className="text-xs text-muted [overflow-wrap:anywhere]" data-testid="connect-template-note">
            {t(kase === 'sign_in' ? 'connect.templateNoteSignIn' : 'connect.templateNote')}
          </p>
        )}
        {r.why && <p className="whitespace-pre-wrap text-muted [overflow-wrap:anywhere]">{r.why}</p>}
        {r.notes && (
          <div data-testid="connect-notes">
            <p id={`${id}-notes`} className="mb-1 text-xs font-medium text-ink">
              {t('connect.notes')}
            </p>
            <pre
              className="scroll-thin max-h-40 overflow-auto rounded-lg border border-line bg-subtle px-3 py-2 font-mono text-xs whitespace-pre-wrap text-muted [overflow-wrap:anywhere]"
              role="group"
              aria-labelledby={`${id}-notes`}
              tabIndex={0}
              data-testid="connect-notes-text"
            >
              {r.notes}
            </pre>
          </div>
        )}

        {kase === 'key' && (
          <div>
            <label className="block">
              <span className="mb-1.5 block text-label font-medium text-ink">{t(r.addressKey ? 'connect.addressKey' : 'connect.key', { name })}</span>
              <input
                className={inputCls}
                type="password"
                name="connect-key"
                autoComplete="off"
                spellCheck={false}
                autoCapitalize="off"
                value={key}
                disabled={!secure}
                aria-describedby={`${id}-where`}
                onChange={(e) => setKey(e.target.value)}
                data-testid="connect-key"
              />
            </label>
            <p id={`${id}-where`} className="mt-1.5 flex items-start gap-1.5 text-xs text-muted" data-testid="connect-where">
              <Lock size={12} className="mt-0.5 shrink-0" aria-hidden />
              <span className="min-w-0 [overflow-wrap:anywhere]">{t(r.addressKey ? 'connect.addressKeyWhere' : 'connect.keyWhere', { host })}</span>
            </p>
            {keyPage && (
              <p className="mt-1.5 text-xs" data-testid="connect-key-page">
                <a href={keyPage.href} target="_blank" rel="noopener noreferrer" className="inline-flex min-w-0 items-start gap-1 text-accent-text hover:underline">
                  <ExternalLink size={12} className="mt-0.5 shrink-0" aria-hidden />
                  <span className="min-w-0 [overflow-wrap:anywhere]">{t(keyPage.help ? 'connect.keyHelp' : 'connect.keyPage')} · <strong className="font-semibold">{keyPage.host}</strong>{keyPage.path}</span>
                </a>
              </p>
            )}
            {!secure && (
              <p className="mt-1.5 text-xs text-warn" data-testid="connect-https-only">
                {t('credentials.httpsOnly')}
              </p>
            )}
          </div>
        )}
        {kase === 'sign_in' && (
          <p className="flex items-start gap-1.5 text-muted" data-testid="connect-where">
            <Lock size={14} className="mt-0.5 shrink-0" aria-hidden />
            <span className="min-w-0 [overflow-wrap:anywhere]">{t('connect.signInWhere')}</span>
          </p>
        )}
        {kase === 'sign_in' && phone && <p className="text-xs text-faint">{t('integrations.signIn.phone')}</p>}
        {kase === 'none' && (
          <p className="text-muted [overflow-wrap:anywhere]" data-testid="connect-where">
            {t('connect.noKey', { host })}
          </p>
        )}
        {kase === 'google_drive' && (
          <>
            <p className="text-muted">{t('drive.description')}</p>
            {/* what connecting sends where: said where it is connected (a computer, in the phone app) */}
            {!phone && <p className="rounded-xl bg-subtle p-3 text-xs text-muted">{t('drive.privacy')}</p>}
            {/* the phone app: the same one line as Settings › Connectors › Google Drive there (pages/Connectors.tsx) */}
            {phone && (
              <p className="text-muted" data-testid="connect-drive-on-computer">
                {t(r.reconnect ? 'integrations.reconnectOnComputer' : 'integrations.onComputer', { name: builtInName('google-drive') })}
              </p>
            )}
            {teamWay && !drive.inProgress && <p className="text-muted" data-testid="connect-team-way">{t('connect.teamWay')}</p>}
            {drive.inProgress && drive.flow && <DriveFlowPanel d={drive} flow={drive.flow} />}
            {drive.error && <ErrorNote>{t('drive.failed')}</ErrorNote>}
          </>
        )}
        {kase === 'google_app' && googleId && (
          <>
            <p className="text-muted">{t(lineKey(googleId))}</p>
            {teamWay && <p className="text-muted" data-testid="connect-team-way">{t('connect.teamWay')}</p>}
            {phone
              ? <p className="text-muted" data-testid="connect-own-on-computer">{t(r.reconnect ? 'integrations.reconnectOnComputer' : 'integrations.onComputer', { name: builtInName(googleId) })}</p>
              : !gapp.inProgress && <p className="flex items-start gap-1.5 text-xs text-muted" data-testid="connect-own-where"><Lock size={12} className="mt-0.5 shrink-0" aria-hidden /><span className="min-w-0 [overflow-wrap:anywhere]">{t('connect.signInWhere')}</span></p>}
            <SignInSteps d={gapp} testId="connect-gapp" failed={t(signInFailedKey(gapp.reason))} />
          </>
        )}

        {team && !signInId && !r.reconnect && (
          <fieldset>
            <legend className="mb-1.5 text-label font-medium text-ink">{t('connect.access')}</legend>
            <div className="flex flex-wrap gap-2">
              {(['me', 'everyone'] as const).map((a) => (
                <label key={a} className={clsx('flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2', access === a ? 'border-accent bg-accent-soft' : 'border-line hover:bg-hover')}>
                  <input type="radio" name={`${id}-access`} value={a} checked={access === a} disabled={working} onChange={() => setAccess(a)} className="accent-[var(--c-accent)]" data-testid={`connect-access-${a}`} />
                  {t(a === 'me' ? 'connect.access.me' : 'connect.access.everyone')}
                </label>
              ))}
            </div>
          </fieldset>
        )}

        {flow && (
          <div className="space-y-2 rounded-xl border border-line bg-subtle p-3" data-testid="connect-signin">
            {['starting', 'pending', 'exchanging'].includes(flow.state) ? (
              <>
                <p role="status">{t('integrations.signIn.waiting')}{flow.state !== 'starting' && <CopySignInLink url={flow.url} testId="connect-signin-copy-link" />}</p>
                {service && adminAllowsDomains(service.url) && <p className="text-xs break-words text-faint" data-testid="connect-signin-domains">{t('integrations.signIn.domainBlocked', { name, host: signInReturnHost(flow.url) })}</p>}
              </>
            ) : (
              <p role="alert" className="text-danger">
                {flow.state === 'expired' ? t('integrations.signIn.expired') : flow.reason || t('integrations.signIn.failed')}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2">
              {flow.url && ['pending', 'exchanging'].includes(flow.state) && (
                <LinkButton variant="primary" size="sm" href={flow.url}>
                  {t('integrations.signIn.open')}
                </LinkButton>
              )}
              {/* waiting too: a window closed before it finished needs a way back (QA TC-1417) */}
              {flow.state !== 'starting' && (
                <Button size="sm" onClick={() => void signIn.start(flow.id)} data-testid="connect-signin-retry">
                  {t('common.retry')}
                </Button>
              )}
              {/* the service offers no sign-in for apps: the card closes and the AI raises a key card at once */}
              {flow.noSignIn && !r.template && (
                <Button size="sm" variant="primary" disabled={busy !== null} onClick={() => { signIn.cancel(); void run('skip', () => skipConnect(r, true)) }} data-testid="connect-use-key">
                  {t('connect.useKey')}
                </Button>
              )}
              <Button size="sm" variant="ghost" onClick={signIn.cancel}>
                {['failed', 'expired'].includes(flow.state) ? t('common.close') : t('common.cancel')}
              </Button>
            </div>
          </div>
        )}

        {(busy === 'connect' || busy === 'done') && (
          <p role="status" className="text-xs text-muted" data-testid="connect-progress">
            {t('connect.checking')}
          </p>
        )}
        {lastError && (
          <div role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-danger" data-testid="connect-last-error">
            <p className="[overflow-wrap:anywhere]">{t('connect.retry', { reason: lastError })}</p>
            {unchecked && kase === 'key' && (
              <Button size="sm" className="mt-2" disabled={working || !key.trim()} onClick={() => void connectKey(true)} data-testid="connect-save-anyway">
                {t('connect.saveAnyway')}
              </Button>
            )}
          </div>
        )}
        {error && (
          <p role="alert" className="text-xs text-danger [overflow-wrap:anywhere]" data-testid="connect-error">
            {error}
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line px-4 py-2.5">
        <Button size="sm" variant="ghost" disabled={busy !== null} busy={busy === 'skip'} onClick={skip} data-testid="connect-skip">
          {t('connect.notNow')}
        </Button>
        {/* Drive: the person's own sign-in stays the primary; a Google app: their own is a page away, the team's is here */}
        {kase !== 'google_app' && teamConnect}
        {primary}
        {kase === 'google_app' && teamConnect}
      </div>
    </form>
  )
}

/** Connect for the team on a Google card (owners and admins): the dialog of Admin › Connected apps; once the team's
 * shared account works, the card finishes (the server reads it again). Shown only where this server can connect it for
 * the team (useGoogleTeam's `of`), so a failed read or an older server shows the person's own way alone. */
function TeamConnect({ id, primary, disabled, onConnected }: { id: BuiltInId; primary: boolean; disabled: boolean; onConnected: () => void }) {
  const t = useT()
  const google = useGoogleTeam()
  const [open, setOpen] = useState(false)
  if (!google.of(id)) return null
  const close = async () => {
    setOpen(false)
    google.reload()
    if (await googleTeamOn(id)) onConnected()
  }
  return (
    <>
      <Button size="sm" variant={primary ? 'primary' : 'secondary'} disabled={disabled} onClick={() => setOpen(true)} data-testid="connect-team">
        {t('connect.teamConnect')}
      </Button>
      {open && <GoogleTeamDialog app={id} google={google} onClose={() => void close()} />}
    </>
  )
}
