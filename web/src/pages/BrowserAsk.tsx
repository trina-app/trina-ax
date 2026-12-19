// /browser-ask/<id>: one of my own MCP apps (Claude Code, Codex, Claude) wants to open a site in one of my linked browser
// profiles that nobody allowed there, an address that is not plain, or an office-network address
// (server/src/chrome/asks.ts). The app sends me here (MCP URL elicitation, its tool error, or the realtime notice); I
// answer once, Always (kept for that profile, as the site card's Always) or no. Only the person it is for sees it:
// another person's, an answered or an expired question is the server's 404, said in plain words. The look is the
// consent page's (pages/ConnectorConsent.tsx): a page of its own in FocusFrame, no sidebar (App.tsx, outside <Layout />),
// with a way Home once it is over.
import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { API, REMOTE_MCP, type BrowserAskView } from '@mycel/shared/api'
import { PRODUCT } from '@mycel/shared'
import { api, ApiError, errorText } from '../lib/api'
import { formatDate } from '../lib/format'
import { useLocale, useT } from '../i18n'
import { Button, ErrorNote, Skeleton } from '../components/ui'
import { destructive } from '../lib/destructive'
import { FocusFrame } from '../components/FocusFrame'

type Decision = 'once' | 'always' | 'all' | 'all_profiles' | 'no'
type State = { kind: 'loading' } | { kind: 'open'; ask: BrowserAskView } | { kind: 'gone' } | { kind: 'done'; name: string; no?: { host: string; profile: string } } | { kind: 'disconnected'; name: string }
const gone = (e: unknown) => e instanceof ApiError && e.status === 404

export default function BrowserAsk() {
  const { id = '' } = useParams(), t = useT(), locale = useLocale()
  const [state, setState] = useState<State>({ kind: 'loading' }), [error, setError] = useState<string | null>(null), [busy, setBusy] = useState<string | null>(null)
  const life = useRef(0), writing = useRef(false)
  useEffect(() => {
    const generation = ++life.current
    setState({ kind: 'loading' }); setError(null); setBusy(null); writing.current = false
    void api.call(API.browserAsk, { params: { id } }).then((ask) => { if (generation === life.current) setState({ kind: 'open', ask }) })
      .catch((e) => { if (generation === life.current) { if (gone(e)) setState({ kind: 'gone' }); else setError(errorText(e, locale, t('error.network'))) } })
    return () => { life.current++ }
    // Locale is presentation only; it must not reload an open question.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])
  const act = async (what: string, run: () => Promise<unknown>, after: State) => {
    if (writing.current) return
    writing.current = true; setBusy(what); setError(null)
    const generation = life.current
    try { await run(); if (generation === life.current) setState(after) }
    catch (e) { if (generation === life.current) { if (gone(e)) setState({ kind: 'gone' }); else setError(errorText(e, locale, t('error.network'))) } }
    finally { if (generation === life.current) { writing.current = false; setBusy(null) } }
  }
  const ask = state.kind === 'open' ? state.ask : null
  // the tab's own title (the ask tab may open inactive beside others: the owner's QA walk, 2026-12-18): the site it asks
  // about, in the page's language; back to the app's name when the page goes
  const titleHost = ask ? ask.site ?? ask.host : null
  useEffect(() => {
    if (!titleHost) return
    document.title = `${t('browserAsk.docTitle', { host: titleHost })} · ${PRODUCT.displayName}`
    return () => { document.title = PRODUCT.displayName }
  }, [titleHost, t])
  const decide = (decision: Decision) => ask && void act(decision, () => api.call(API.browserAskDecide, { params: { id }, body: { decision } }), { kind: 'done', name: ask.client.name, ...(decision === 'no' ? { no: { host: ask.site ?? ask.host, profile: ask.profile } } : {}) })
  // it cannot be taken back (the app signs in again), so it asks first; the page says it was done, no toast
  const disconnect = async () => {
    if (!ask || writing.current) return
    await destructive({
      confirm: { title: t('aiApps.disconnectTitle', { name: ask.client.name }), confirm: t('connectors.disconnect') },
      run: () => act('disconnect', () => api.call(REMOTE_MCP.revokeRemoteConnector, { params: { id: ask.client.connectionId } }), { kind: 'disconnected', name: ask.client.name }).then(() => true),
      done: () => null,
    })
  }
  const over = state.kind === 'done' || state.kind === 'disconnected' || state.kind === 'gone'
  const home = over ? <Link to="/" className="mx-auto mt-4 inline-flex min-h-11 items-center text-sm text-muted hover:text-ink" data-testid="browser-ask-home">{t('notFound.home')}</Link> : undefined
  return <FocusFrame testId="browser-ask-scroll" footer={home}>
    <section className="space-y-5" data-testid="browser-ask">
      {error && <ErrorNote>{error}</ErrorNote>}
      {state.kind === 'loading' && !error && <Skeleton lines={4} />}
      {state.kind === 'gone' && <p className="text-sm text-muted" data-testid="browser-ask-gone">{t('browserAsk.gone')}</p>}
      {/* what was decided, as a heading and one line like the question's own page (QA run 3: after "Don't allow" the page
          said only "Done", unstyled; a no now says the site was not opened) */}
      {state.kind === 'done' && <>
        <h1 className="text-title font-semibold break-words" data-testid="browser-ask-done-title">{t(state.no ? 'browserAsk.refusedTitle' : 'browserAsk.allowedTitle')}</h1>
        <p className="text-sm text-muted break-words" data-testid="browser-ask-done">{state.no ? t('browserAsk.refused', { host: state.no.host, profile: state.no.profile, name: state.name }) : t('browserAsk.done', { name: state.name })}</p>
      </>}
      {state.kind === 'disconnected' && <p className="text-sm" data-testid="browser-ask-disconnected">{t('browserAsk.disconnected', { name: state.name })}</p>}
      {ask && <>
        <h1 className="text-title font-semibold break-words" data-testid="browser-ask-title">{t('browserAsk.title', { name: ask.client.name })}</h1>
        <dl className="space-y-3 rounded-xl border border-line p-4 text-sm">
          <div><dt className="text-muted">{t('browserAsk.profile')}</dt><dd className="break-words font-medium" data-testid="browser-ask-profile">{ask.profile}</dd></div>
          <div><dt className="text-muted">{t('browserAsk.address')}</dt><dd className="font-mono text-xs break-all" data-testid="browser-ask-url">{ask.url}</dd></div>
          {ask.kind !== 'site' && <div><dd className="text-muted" data-testid="browser-ask-note">{t(ask.kind === 'office' ? 'browserAsk.officeNote' : 'browserAsk.addressNote')}</dd></div>}
        </dl>
        <p className="text-sm text-muted break-words" data-testid="browser-ask-app">{t('browserAsk.app', { name: ask.client.name, date: formatDate(ask.client.connectedAt, locale) })}</p>
        {/* one under another, the card's width, as a consent screen's (a long site name wraps, never cut) */}
        <div className="flex flex-col gap-2.5" data-testid="browser-ask-actions">
          <Button variant="primary" className="w-full" busy={busy === 'once'} disabled={busy !== null} onClick={() => decide('once')} data-testid="browser-ask-once">{t('browserAsk.once')}</Button>
          {/* names the site it keeps, as the chat's site card does: a long name wraps in the button, never cut (the site is
              what the person agrees to) */}
          {ask.always && <Button className="h-auto! min-h-9 w-full min-w-0 py-1.5 whitespace-normal!" busy={busy === 'always'} disabled={busy !== null} onClick={() => decide('always')} data-testid="browser-ask-always"><span className="min-w-0 break-words">{t('ask.chromeAlways', { site: ask.site ?? ask.host })}</span></Button>}
          {ask.allSites && <Button className="h-auto! min-h-9 w-full min-w-0 py-1.5 whitespace-normal!" busy={busy === 'all'} disabled={busy !== null} onClick={() => decide('all')} data-testid="browser-ask-all"><span className="min-w-0 break-words">{t('browserAsk.all')}</span></Button>}
          <Button variant="ghost" className="w-full" busy={busy === 'no'} disabled={busy !== null} onClick={() => decide('no')} data-testid="browser-ask-no">{t('browserAsk.no')}</Button>
        </div>
        {/* "모든 프로필에 적용": every profile of mine, now and later (docs/decisions/20261130-browser-all-profiles.md); a link,
            not a fifth button */}
        {ask.allProfiles && <button type="button" className="block text-sm font-medium text-accent-text hover:underline disabled:opacity-50 max-md:min-h-11" title={t('ask.chromeAllProfilesFull')} disabled={busy !== null} onClick={() => decide('all_profiles')} data-testid="browser-ask-all-profiles">{t('ask.chromeAllProfiles')}</button>}
        <button type="button" className="block text-xs text-muted underline underline-offset-2 hover:text-ink disabled:opacity-50 max-md:min-h-11" disabled={busy !== null} onClick={() => void disconnect()} data-testid="browser-ask-disconnect">{t('browserAsk.disconnect')}</button>
      </>}
    </section>
  </FocusFrame>
}
