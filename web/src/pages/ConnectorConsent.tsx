import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { REMOTE_CONSENT_EXPIRED, REMOTE_MCP, type RemoteConsentInfo } from '@mycel/shared/api'
import { api, ApiError, errorText } from '../lib/api'
import { useLocale, useT } from '../i18n'
import { Button, ErrorNote, Skeleton } from '../components/ui'
import { isGuestMe } from '../lib/guests'
import { useMe } from '../store/session'
import { FocusFrame, HomeLink } from '../components/FocusFrame'

/** The connector scopes the person chooses here (server policy.ts OPTIONAL_SCOPES), whatever the app asked for. Group
 * management (mcp:admin) is no choice: an owner's or admin's connection gets it (`request.admin`). Reading the
 * person's conversations starts ticked; sending in them as the person starts unticked and needs reading. */
const WRITE_SCOPE = 'mcp:write', ROOMS_SCOPE = 'mcp:rooms', ROOMS_WRITE_SCOPE = 'mcp:rooms.write'
/** the person's linked browser profiles (Chrome, Edge, Brave): the strongest box, unticked at first; tickable without a
 * linked profile too (the line then says to link one first) */
const BROWSER_SCOPE = 'mcp:browser'
/** ask the team's AI (tools ask / ask_result): offered only while the team's switch is on, unticked at first */
const AGENT_SCOPE = 'mcp:agent'
/** where a decision may send the browser: Claude's and ChatGPT's own callbacks (server policy.ts HOSTED), or an app on
 * this computer */
const HOSTED_CALLBACKS = ['https://claude.ai/api/mcp/auth_callback', 'https://chatgpt.com/connector_platform_oauth_redirect']
/** The request expired, was decided, or another login session opened it (QA TC-2970): the server's 404 says so */
export const consentExpired = (e: unknown) => e instanceof ApiError && e.code === 'not_found' && e.body.params?.reason === REMOTE_CONSENT_EXPIRED

/** One optional permission: a checkbox with its name and a plain line on what it allows. */
function Choice({ testId, checked, disabled, onChange, title, hint }: { testId: string; checked: boolean; disabled: boolean; onChange: (v: boolean) => void; title: string; hint: string }) {
  return <label className="flex items-start gap-3 rounded-xl border border-line p-4" data-testid={testId}>
    <input type="checkbox" className="mt-0.5" checked={checked} disabled={disabled} onChange={e => onChange(e.target.checked)} data-testid={testId + '-check'} />
    <span className="min-w-0"><span className="block font-medium">{title}</span><span className="mt-1 block text-muted">{hint}</span></span>
  </label>
}

/** A redirect is returned only after authenticated, CSRF-protected explicit consent. */
export default function ConnectorConsent() {
  // a guest is in one place only: no app may be connected to their account (the server refuses too), so they read why
  // here instead of being sent Home without a word
  if (isGuestMe(useMe())) return <GuestNotice />
  return <ConnectorConsentForm />
}

function GuestNotice() {
  const t = useT()
  return <FocusFrame footer={<HomeLink testId="connector-home" />}><section className="space-y-3" data-testid="connector-guest-notice">
    <h1 className="text-title font-semibold">{t('connectors.guestTitle')}</h1>
    <p className="text-sm text-muted">{t('connectors.guestBody')}</p>
  </section></FocusFrame>
}

function ConnectorConsentForm() {
  const [params] = useSearchParams(), id = params.get('id') ?? '', t = useT(), locale = useLocale()
  const [request, setRequest] = useState<RemoteConsentInfo | null>(null), [error, setError] = useState<string | null>(null), [busy, setBusy] = useState(false)
  // Reading files is always granted. Writing starts ticked only when the app asked for it; reading conversations
  // starts ticked, writing in them unticked
  const [write, setWrite] = useState(false), [rooms, setRooms] = useState(true), [roomsWrite, setRoomsWrite] = useState(false), [browser, setBrowser] = useState(false), [agent, setAgent] = useState(false)
  const life = useRef(0), writing = useRef(false)
  useEffect(() => {
    const generation = ++life.current
    setRequest(null); setError(null); setBusy(false); setWrite(false); setRooms(true); setRoomsWrite(false); setBrowser(false); setAgent(false); writing.current = false
    if (!/^[A-Za-z0-9_-]{43}$/.test(id)) { setError(t('connectors.expired')); return () => { life.current++ } }
    void api.call(REMOTE_MCP.getRemoteConnectorConsent, { params: { id } }).then(value => {
      if (generation === life.current) { setRequest(value); setWrite(value.scopes.includes(WRITE_SCOPE)) }
    }).catch(e => { if (generation === life.current) setError(consentExpired(e) ? t('connectors.expired') : errorText(e, locale, t('error.network'))) })
    return () => { life.current++ }
    // Locale is presentation only; it must not reset or unlock a pending consent decision.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])
  const offers = (scope: string) => !!request?.optional.includes(scope)
  const decide = async (allow: boolean) => {
    if (!request || writing.current) return
    writing.current = true; setBusy(true); setError(null)
    const generation = life.current
    try {
      // the conversation boxes only when the server offers them (an older server's body has no such fields)
      const talk = offers(ROOMS_SCOPE) ? { rooms, roomsWrite: rooms && offers(ROOMS_WRITE_SCOPE) && roomsWrite } : {}
      // the browser box likewise only when offered
      const drive = offers(BROWSER_SCOPE) ? { browser } : {}
      // and the team's AI only while the team's switch is on
      const ask = offers(AGENT_SCOPE) ? { agent } : {}
      const body = allow ? { allow, write: offers(WRITE_SCOPE) && write, ...talk, ...drive, ...ask } : { allow }
      const result = await api.call(REMOTE_MCP.decideRemoteConnectorConsent, { params: { id }, body })
      if (generation !== life.current) return
      const target = new URL(result.redirectUrl)
      const hosted = HOSTED_CALLBACKS.includes(target.origin + target.pathname)
      const native = target.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(target.hostname) && target.pathname === '/callback'
      if (target.username || target.password || target.hash || (!hosted && !native)) throw new Error('Invalid callback')
      window.location.assign(target.href)
    } catch (e) {
      if (generation !== life.current) return
      // expired while the page was open (or decided in another tab): the old request with Allow / Deny goes away
      if (consentExpired(e)) { setRequest(null); setError(t('connectors.expired')) } else setError(errorText(e, locale, t('error.network')))
    } finally { if (generation === life.current) { writing.current = false; setBusy(false) } }
  }
  // the browser box: the strongest, unticked at first; when the app asked for it, it comes first (above the files)
  const browserBox = request && offers(BROWSER_SCOPE) ? <Choice testId="connector-browser" checked={browser} disabled={busy} onChange={setBrowser} title={t('connectors.browserOptIn')} hint={request.browserProfiles === 0 ? `${t('connectors.browser')} ${t('connectors.browserNoProfile')}` : t('connectors.browser')} /> : null
  const browserFirst = !!request && offers(BROWSER_SCOPE) && request.scopes.includes(BROWSER_SCOPE)
  const choices = request && request.optional.length > 0 ? <fieldset className="space-y-2 text-sm" data-testid="connector-optional">
    <legend className="mb-2 text-xs font-medium text-muted">{t('connectors.choose')}</legend>
    {browserFirst && browserBox}
    {offers(WRITE_SCOPE) && <Choice testId="connector-write" checked={write} disabled={busy} onChange={setWrite} title={t('connectors.writeOptIn')} hint={t('connectors.write')} />}
    {offers(ROOMS_SCOPE) && <Choice testId="connector-rooms" checked={rooms} disabled={busy} onChange={(v) => { setRooms(v); if (!v) setRoomsWrite(false) }} title={t('connectors.roomsOptIn')} hint={t('connectors.rooms')} />}
    {offers(ROOMS_SCOPE) && offers(ROOMS_WRITE_SCOPE) && <Choice testId="connector-rooms-write" checked={rooms && roomsWrite} disabled={busy || !rooms} onChange={setRoomsWrite} title={t('connectors.roomsWriteOptIn')} hint={t('connectors.roomsWrite')} />}
    {offers(AGENT_SCOPE) && <Choice testId="connector-agent" checked={agent} disabled={busy} onChange={setAgent} title={t('connectors.agentOptIn')} hint={t('connectors.agent')} />}
    {!browserFirst && browserBox}
  </fieldset> : null
  // a page of its own (components/FocusFrame.tsx: no sidebar, App.tsx outside <Layout />) that scrolls in its own area,
  // with Allow / Deny kept in view at the bottom: the page is longer than a 1280x720 window or a phone (QA TC-168)
  // expired, decided elsewhere or failed to load: nothing left to decide here, so the way into the app
  return <FocusFrame testId="connector-consent-scroll" footer={!request && error ? <HomeLink testId="connector-home" /> : undefined}>
  <section className="space-y-5" data-testid="connector-consent">
    <div><h1 className="text-title font-semibold">{t('connectors.consentTitle')}</h1><p className="mt-2 text-sm text-muted">{t('connectors.consentDescription')}</p></div>
    {error && <ErrorNote>{error}</ErrorNote>}
    {!request && !error && <Skeleton lines={4} />}
    {request && <>
      <dl className="space-y-3 rounded-xl border border-line p-4 text-sm">
        <div><dt className="text-muted">{t('connectors.client')}</dt><dd className="break-words font-medium">{request.clientName}</dd></div>
        <div><dt className="text-muted">{t('connectors.callback')}</dt><dd className="break-all" data-testid="connector-callback">{request.redirectUri ?? request.redirectOrigin}</dd></div>
        <div><dt className="text-muted">{t('connectors.address')}</dt><dd className="break-all">{request.resource}</dd></div>
      </dl>
      {browserFirst && choices}
      <div className="space-y-2 text-sm">
        <p className="text-xs font-medium text-muted">{t('connectors.always')}</p>
        <ul className="list-disc space-y-2 pl-5" data-testid="connector-granted">
          <li>{t('connectors.read')}</li>
          <li>{t('connectors.offline')}</li>
        </ul>
      </div>
      {!browserFirst && choices}
      {request.admin && <p className="text-sm" data-testid="connector-admin">{t('connectors.adminIncluded')}</p>}
      <p className="text-sm text-muted">{t('connectors.sessionBound')}</p><p className="text-sm text-muted">{t('connectors.scopeLimit')}</p>
      <div className="sticky bottom-0 z-20 -mx-6 -mb-6 flex gap-3 rounded-b-2xl border-t border-line bg-surface px-6 py-4 max-sm:-mx-4 max-sm:-mb-10 max-sm:rounded-none max-sm:bg-canvas max-sm:px-4 max-sm:pb-[calc(1rem+var(--safe-bottom,0px))]" data-testid="connector-actions"><Button variant="primary" busy={busy} disabled={busy} onClick={() => void decide(true)} data-testid="connector-allow">{t('connectors.allow')}</Button><Button disabled={busy} onClick={() => void decide(false)} data-testid="connector-deny">{t('connectors.deny')}</Button></div>
    </>}
  </section>
  </FocusFrame>
}
