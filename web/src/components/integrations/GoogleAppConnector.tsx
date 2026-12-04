// Gmail, Google Calendar, Google Docs and Google Sheets for one person (docs/GOOGLE-APPS.md; the API is
// shared/src/api/google-apps.ts): one Google sign-in per app, the same steps as Google Drive's (useSignInFlow): Connect
// opens Google at once, back from it a question and the account (GoogleAccount.tsx) ask to confirm it, then the app is connected. Its page
// (GoogleAppDetail, AppDetail.tsx) then shows Connected and ⋯ (Settings: ask before each change, or Always allow;
// Reconnect; Disconnect). An app that cannot be connected says why in plain words, an admin gets the way to set it up,
// and a member whose team has not set it up asks an admin to add it (AskAdmin.tsx). In the phone app nothing signs in to
// Google (connecting is done on a computer, QA TC-262): the page shows what it is now, Settings and Disconnect once it is
// connected, and one line "Connect … on a computer" when that can be done there.
import { Check, Settings2 } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { API, type GoogleAppId, type GoogleAppView } from '@mycel/shared/api'
import { api } from '../../lib/api'
import { mobileApp } from '../../lib/mobile'
import { builtInLogo, builtInName, canChange, categoryKey, aboutKey, GOOGLE, GOOGLE_APP_ORDER, GOOGLE_PRIVACY, GOOGLE_TERMS, lineKey, toolWords, unavailableKeys, developerKey, signInFailedKey, showUnverifiedHint } from '../../lib/googleApps'
import { useT } from '../../i18n'
import { isAdmin, useMe } from '../../store/session'
import { toast } from '../../store/ui'
import { peekCached, rememberCached } from '../../store/listCache'
import { Button, Modal, confirmDialog } from '../ui'
import { useSignInFlow, type SignInOps } from '../settings/DriveConnection'
import { CardMenu } from './AppConnectorCard'
import { BrowserWait } from './BrowserWait'
import { googleLink } from './googleLink'
import { AppDetail } from './AppDetail'
import { AskAdminAction, type AskState } from './AskAdmin'
import { GoogleUnverifiedNote } from './GoogleUnverifiedNote'
import { GoogleMfaNote } from './GoogleMfaNote'
import { GoogleAccountBlock } from './GoogleAccount'
import { googleStartBody, openGoogleConnections } from '../../lib/driveSignIn'

const opsFor = (app: GoogleAppId, current: () => Promise<GoogleAppView>): SignInOps<GoogleAppView> => ({
  authorize: () => api.call(API.authorizeGoogleApp, { params: { app }, body: googleStartBody() }),
  poll: (id) => api.call(API.googleAppFlow, { params: { app, id } }),
  complete: (id) => api.call(API.completeGoogleAppFlow, { params: { app, id }, body: {} }),
  cancel: (id) => api.call(API.cancelGoogleAppFlow, { params: { app, id } }),
  current,
})

/** One app's sign-in. `onConnected`: the app's view once it is connected (here or in another window). */
function useGoogleAppFlow(app: GoogleAppId, current: () => Promise<GoogleAppView>, onConnected: (v: GoogleAppView) => void) {
  const ops = useMemo(() => opsFor(app, current), [app, current])
  return useSignInFlow(ops, onConnected)
}
export type GoogleAppFlowState = ReturnType<typeof useGoogleAppFlow>

/** One app's own sign-in outside its page (the chat's connect card, components/chat/ConnectCard.tsx): the same steps as
 * Connect and Reconnect there, its state read again from the server once Google is done. */
export function useGoogleAppSignIn(app: GoogleAppId, onConnected: (v: GoogleAppView) => void) {
  const current = useCallback(async () => (await api.call(API.myGoogleApps)).apps.find((x) => x.id === app)!, [app])
  return useGoogleAppFlow(app, current, onConnected)
}

/**
 * The person's Google apps, for the Connectors page and each app's page: the views (null while loading; empty when this
 * server has none, an older server), one sign-in per app, Settings and Disconnect. Kept by the Connectors layout so a +
 * on a card can open Google during the click and the app's page shows the same sign-in.
 */
const GOOGLE_APPS_KEY = 'connectors:googleApps'
export function useGoogleApps() {
  const t = useT()
  // as this window last had them (store/listCache.ts): Connectors shows them at once on a visit after the first
  const [apps, setApps] = useState<GoogleAppView[] | null>(() => peekCached<GoogleAppView[]>(GOOGLE_APPS_KEY) ?? null)
  useEffect(() => { if (apps) rememberCached(GOOGLE_APPS_KEY, apps) }, [apps])
  const [busy, setBusy] = useState<GoogleAppId | null>(null)
  const life = useRef(0)
  const load = useCallback(async () => {
    const g = life.current
    try {
      const r = await api.call(API.myGoogleApps)
      if (g === life.current) setApps(r.apps)
    } catch { if (g === life.current) setApps((a) => a ?? []) }
  }, [])
  useEffect(() => { void load(); return () => { life.current++ } }, [load])
  const replace = useCallback((v: GoogleAppView) => setApps((a) => (a ? a.map((x) => (x.id === v.id ? v : x)) : [v])), [])
  const currentOf = useCallback((app: GoogleAppId) => async () => {
    const r = await api.call(API.myGoogleApps)
    setApps(r.apps)
    return r.apps.find((x) => x.id === app)!
  }, [])
  const cur = useMemo(() => Object.fromEntries(GOOGLE_APP_ORDER.map((id) => [id, currentOf(id)])) as Record<GoogleAppId, () => Promise<GoogleAppView>>, [currentOf])
  const done = (v: GoogleAppView) => { replace(v); toast({ level: 'success', text: t('gapps.connected', { name: builtInName(v.id) }) }) }
  // four fixed apps: one sign-in each, always in this order
  const flows: Record<GoogleAppId, GoogleAppFlowState> = {
    gmail: useGoogleAppFlow('gmail', cur.gmail, done),
    calendar: useGoogleAppFlow('calendar', cur.calendar, done),
    docs: useGoogleAppFlow('docs', cur.docs, done),
    sheets: useGoogleAppFlow('sheets', cur.sheets, done),
  }
  // the choice shows at once; it goes back if the server refuses
  const setPolicy = async (app: GoogleAppId, writePolicy: 'ask' | 'allow') => {
    const before = apps?.find((x) => x.id === app)?.writePolicy
    setApps((a) => a?.map((x) => (x.id === app ? { ...x, writePolicy } : x)) ?? a)
    setBusy(app)
    try { replace(await api.call(API.updateGoogleApp, { params: { app }, body: { writePolicy } })) }
    catch {
      if (before) setApps((a) => a?.map((x) => (x.id === app ? { ...x, writePolicy: before } : x)) ?? a)
      toast({ level: 'error', text: t('gapps.saveFailed') })
    }
    finally { setBusy(null) }
  }
  const disconnect = async (app: GoogleAppId) => {
    const name = builtInName(app)
    if (!await confirmDialog({ title: t('gapps.disconnectTitle', { name }), body: t('gapps.disconnectBody', { name }), confirm: t('drive.disconnect'), danger: true })) return
    setBusy(app)
    try {
      const r = await api.call(API.disconnectGoogleApp, { params: { app } })
      setApps((a) => a?.map((x) => (x.id === app ? { ...x, status: 'disconnected', account: null, serviceDown: false } : x)) ?? a)
      // the hosting service's shared app keeps the grant for the person's other Trina servers: Google's own page removes it
      if (r.revocation === 'kept') toast({ level: 'success', text: t('gapps.disconnectedKept', { name }), ms: 9000, action: { label: t('drive.removeAtGoogle'), run: openGoogleConnections } })
      else toast({ level: 'success', text: r.revocation === 'unavailable' ? t('gapps.disconnectedNoRevoke', { name }) : t('gapps.disconnected', { name }) })
      void load()
    } catch { toast({ level: 'error', text: t('gapps.saveFailed') }) }
    finally { setBusy(null) }
  }
  return { apps, load, flows, setPolicy, disconnect, busy }
}
export type GoogleAppsState = ReturnType<typeof useGoogleApps>

/** The steps of a sign-in under way, under the page's header: waiting for Google (with its link, Try again and Cancel),
 * then the question and the account to confirm, with Connect this account and Cancel. `inDialog`: the steps of a dialog
 * (GoogleAppTeam.tsx), whose footer holds Cancel and Connect this account (GoogleAccount.tsx DialogSignInActions); `question`: the line
 * above the account there. */
export function SignInSteps({ d, testId, failed, inDialog, question }: { d: GoogleAppFlowState; testId: string; failed: string; inDialog?: boolean; question?: string }) {
  const t = useT()
  const flow = d.inProgress ? d.flow : null
  return (
    <>
      {flow && flow.state !== 'ready' && (
        <BrowserWait google framed text={t('drive.waitingShort')} testId={`${testId}-waiting`} retryTestId={`${testId}-retry-wait`} cancelTestId={`${testId}-cancel`} busy={d.busy}
          onRetry={() => void d.start()} onCancel={inDialog ? undefined : () => void d.cancel()} link={googleLink(d, t('drive.openGoogle'))} copyLink={d.openedUrl} />
      )}
      {flow?.state === 'ready' && (
        <div className="space-y-2" data-testid={`${testId}-confirm-step`}>
          <p role="status" className="text-sm font-medium text-ink">{question ?? t('drive.confirmAccount')}</p>
          <GoogleAccountBlock account={flow.account} testId={`${testId}-account`} busy={d.busy} onOther={inDialog ? () => void d.start() : undefined} />
          {!inDialog && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Button size="sm" variant="primary" busy={d.busy} onClick={() => void d.complete()} data-testid={`${testId}-confirm`}>{t('drive.confirm')}</Button>
              <Button size="sm" variant="ghost" disabled={d.busy} onClick={d.cancel} data-testid={`${testId}-cancel`}>{t('common.cancel')}</Button>
            </div>
          )}
        </div>
      )}
      {d.error && !flow && <p className="text-sm text-danger" role="alert" data-testid={`${testId}-error`}>{d.reason === 'timeout' ? t('connect.wait.timedOut') : failed}</p>}
    </>
  )
}

/** What a member's page offers for an app the team has not set up: ask an admin to add it (AskAdmin.tsx). */
export interface AskProps { state: AskState; busy: boolean; onAsk: () => void; onWithdraw?: () => void; error?: string | null }

/** A Google app's page. `ask`: a member, and the team has not set it up: "Ask admin to add it" takes the place of the
 * Connect button and of the line that says it is not set up. */
export function GoogleAppDetail({ v, g, ask }: { v: GoogleAppView; g: GoogleAppsState; ask?: AskProps }) {
  const t = useT()
  const admin = isAdmin(useMe())
  const [settings, setSettings] = useState(false)
  const d = g.flows[v.id]
  const name = builtInName(v.id)
  const flow = d.inProgress ? d.flow : null
  const why = !v.available ? unavailableKeys(v.reason, admin) : null
  const busy = g.busy === v.id || d.busy
  const linked = v.status !== 'disconnected'
  const menu = (
    <CardMenu label={t('appConnectors.more', { name })} testId="gapp-menu" items={[
      ...(v.status === 'connected' ? [{ label: t('gapps.settings'), onSelect: () => setSettings(true), testId: 'gapp-settings' }] : []),
      ...(v.available && v.status === 'connected' ? [{ label: t('drive.reconnect'), onSelect: () => void d.start(), disabled: busy, testId: 'gapp-menu-reconnect' }] : []),
      { label: t('drive.disconnect'), onSelect: () => void g.disconnect(v.id), danger: true, disabled: busy, testId: 'gapp-menu-disconnect' },
    ]} />
  )
  // the phone app: no Connect, Reconnect or Try in chat; Disconnect is a button of its own (the ⋯ would hold only it)
  const inApp = !!mobileApp() && !ask
  const disconnect = <Button disabled={busy} onClick={() => void g.disconnect(v.id)} data-testid="gapp-disconnect">{t('drive.disconnect')}</Button>
  const onComputer = inApp && !flow && v.available && v.status !== 'connected'
    ? t(v.status === 'needs_reconnect' ? 'integrations.reconnectOnComputer' : 'integrations.onComputer', { name }) : null
  const actions = flow ? null
    : ask ? <AskAdminAction state={ask.state} busy={ask.busy} onAsk={ask.onAsk} onWithdraw={ask.onWithdraw} />
    : inApp ? (linked ? (
      <>
        {v.status === 'connected' && <Button onClick={() => setSettings(true)} data-testid="gapp-settings"><Settings2 size={15} aria-hidden /> {t('gapps.settings')}</Button>}
        {disconnect}
      </>
    ) : null)
    : v.status === 'connected' ? (
      <>
        <span className="flex items-center gap-1 text-xs text-ok" data-testid="gapp-connected"><Check size={14} aria-hidden />{t('drive.status.connected')}</span>
        {menu}
      </>
    ) : v.status === 'needs_reconnect' ? (
      <>
        {v.available && <Button variant="primary" busy={d.busy} onClick={() => void d.start()} data-testid="gapp-reconnect">{t('drive.reconnect')}</Button>}
        {menu}
      </>
    ) : (
      <Button variant="primary" busy={d.busy} disabled={!v.available} onClick={() => void d.start()} data-testid="gapp-connect">{t('aiApps.connect')}</Button>
    )
  const state = flow ? `flow-${flow.state}` : !v.available && !linked ? 'unavailable' : v.status
  // the person's own Always allow on the shared account goes (the team's rule stays the admins')
  const askAgain = async (id: string) => {
    try { await api.call(API.stopAlwaysAllow, { params: { id } }); toast({ level: 'success', text: t('integrations.alwaysAllow.stopped', { name }) }) }
    catch { toast({ level: 'error', text: t('gapps.saveFailed') }) }
    void g.load()
  }
  return (
    <>
      <AppDetail embedded inSettings testId="gapp-detail" state={state} logo={builtInLogo(v.id)} name={name} byLine={t('gapps.byLine', { line: t(lineKey(v.id)) })}
        actions={actions}
        status={<>
          {linked && v.account && !flow && (
            <p className="text-sm text-muted" data-testid="gapp-account-line">
              {t(v.status === 'connected' ? 'gapps.connectedAs' : 'gapps.signedInAs', { account: v.account.email ?? v.account.name ?? '' })}
            </p>
          )}
          {v.status === 'needs_reconnect' && !flow && <Note tone="warn" testId="gapp-needs-reconnect">{t('gapps.needsReconnect', { name })}</Note>}
          {onComputer && <Note testId="gapp-on-computer">{onComputer}</Note>}
          {v.status === 'connected' && v.serviceDown && <Note testId="gapp-service-down">{t('gapps.serviceDown', { name })}</Note>}
          {/* the account an admin shared with the team, when it includes this person: used without connecting their own;
              only an owner or admin changes it (Admin › Connectors) */}
          {v.shared && !flow && (
            <Note testId="gapp-shared" tone={v.shared.status === 'connected' ? undefined : 'warn'}>
              {t(v.shared.status === 'connected' ? 'gapps.team.member' : 'gapps.team.memberReconnect', { account: v.shared.account.email ?? v.shared.account.name ?? '', name })}
              {v.shared.alwaysAllowed && <> {t('gapps.team.memberAlways')} <button type="button" className="font-medium text-accent-text underline underline-offset-2" onClick={() => void askAgain(v.shared!.id)} data-testid="gapp-shared-ask-again">{t('integrations.alwaysAllow.stop')}</button></>}
            </Note>
          )}
          {ask && ask.state !== 'none' && <Note testId="service-asked-note">{t('serviceRequest.waiting', { name })}</Note>}
          {ask?.error && <Note tone="warn" testId="service-ask-error">{ask.error}</Note>}
          {why && !ask && (
            <Note testId="gapp-unavailable" reason={v.reason ?? undefined}>
              {t(why.long, { name })}
              {admin && v.reason === 'not_set_up' && <> <Link to={`/admin/connectors?app=${v.id}`} className="font-medium text-accent-text underline underline-offset-2" data-testid="gapp-admin-link">{t('gapps.setUpLink', { name })}</Link></>}
            </Note>
          )}
          {/* before Google opens: Google may call Trina's shared app unverified (QA TC-2957) */}
          {showUnverifiedHint(v) && v.available && !flow && !ask && !inApp && v.status !== 'connected' && <GoogleUnverifiedNote />}
          {v.available && !flow && !ask && v.status !== 'connected' && <GoogleMfaNote />}
          <SignInSteps d={d} testId="gapp" failed={t(signInFailedKey(d.reason))} />
        </>}
        about={t(aboutKey(v.id))}
        canChange={canChange(v.tools)} asks={v.writePolicy}
        developer={t(developerKey(v.id))} category={t(categoryKey(v.id))} signIn={GOOGLE}
        links={{ by: GOOGLE, privacy: GOOGLE_PRIVACY, terms: GOOGLE_TERMS }}
        tools={toolWords(t, v.tools)} />
      {settings && <GoogleAppSettings v={v} busy={g.busy === v.id} onPolicy={(p) => void g.setPolicy(v.id, p)} onClose={() => setSettings(false)} />}
    </>
  )
}

/** A calm line under a page's header: why something is not possible now, or what to do about it. */
export function Note({ children, tone, testId, reason }: { children: React.ReactNode; tone?: 'warn'; testId: string; reason?: string }) {
  return (
    <p className={`border-l-2 py-1 pl-3 text-sm ${tone === 'warn' ? 'border-warn text-ink' : 'border-line text-muted'}`} data-testid={testId} data-reason={reason}>
      {children}
    </p>
  )
}

/** Settings of one connected app: whether the AI asks before it changes or sends something there. Saved at once. */
function GoogleAppSettings({ v, busy, onPolicy, onClose }: { v: GoogleAppView; busy: boolean; onPolicy: (p: 'ask' | 'allow') => void; onClose: () => void }) {
  const t = useT()
  const name = builtInName(v.id)
  // the team turned Always allow off: it asks again after something from outside (QA TC-2944)
  const alwaysOff = useMe()?.team.alwaysAllowOff === true
  const opts = [
    { id: 'ask' as const, label: t('gapps.policy.ask'), line: t('gapps.policy.askLine') },
    { id: 'allow' as const, label: t('gapps.policy.allow'), line: t(alwaysOff ? 'gapps.policy.allowLineOff' : 'gapps.policy.allowLine', { name }) },
  ]
  return (
    <Modal open title={t('gapps.settingsTitle', { name })} onClose={onClose} width={440}
      footer={<Button variant="primary" onClick={onClose} data-testid="gapp-settings-done">{t('common.done')}</Button>}>
      <fieldset className="space-y-2" data-testid="gapp-settings-dialog" disabled={busy}>
        <legend className="mb-2 text-sm text-muted">{t('gapps.policy.question')}</legend>
        {opts.map((o) => (
          <label key={o.id} className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 ${v.writePolicy === o.id ? 'border-accent bg-accent-soft/40' : 'border-line hover:bg-hover'}`}>
            <input type="radio" name="gapp-policy" className="mt-1 accent-[var(--c-accent)]" checked={v.writePolicy === o.id} onChange={() => onPolicy(o.id)} data-testid={`gapp-policy-${o.id}`} />
            <span className="min-w-0">
              <span className="block text-sm font-medium">{o.label}</span>
              <span className="mt-0.5 block text-xs text-muted">{o.line}</span>
            </span>
          </label>
        ))}
      </fieldset>
    </Modal>
  )
}
