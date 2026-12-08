// Admin › AI providers (/admin/providers, in the Connections group; it was "AI engines" plus a separate "AI connections"
// page, and /admin/engines and /admin/credentials lead here; QA TC-191 made it as quiet as Team settings): one row per
// engine (Claude Code, Codex, API): its provider's mark, its name, one state and the on/off switch, what is missing in
// one line. Under it, the provider's accounts in the order they are used, with Add account (the owner or an admin; the
// AI connection dialogs of Credentials.tsx, for this provider's kinds only). The row opens in place for the rest: the
// longer explanation, the version, how it signs in, every model, when it was checked, Check again and the API engine
// form (owner and admins) (address, model, key; ?engine=api opens that row). The team's AI settings (defaults, who picks the engine, members' own accounts, usage
// limits) are in Team settings (TeamAiSettings.tsx); the old ?tab=team address opens them there (AdminLayout.tsx).
// A phone (below 768 px): an engine is one row (its name, its state, a chevron) that opens its own page,
// /admin/providers/<engine> (adminScreens.ts; ?engine= leads there): the state, check again and the switch, what is
// missing, its accounts with Add account, how it signs in, its models and when it was checked (docs/DECISIONS.md "Admin
// and Settings on phones"). A fix that is a command on the server says to do it on a computer there.
import clsx from 'clsx'
import { ChevronRight } from 'lucide-react'
import { useEffect, useId, useState, type ReactNode } from 'react'
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { setupReturnStep } from '../../lib/welcome'
import { CompactRow } from '../../components/CompactRow'
import { SupportDetails } from '../../components/SupportDetails'
import type { EngineId, EngineStatus } from '@mycel/shared/api'
import { api, API } from '../../lib/api'
import { optimistic, optimisticPending, optimisticPendingKeys } from '../../lib/optimistic'
import { formatDateTime } from '../../lib/format'
import { useLocale, useT } from '../../i18n'
import { isAdmin, isOwner, useMeStrict } from '../../store/session'
import { API_PRESETS, apiSaveKey, ownerOnlyAddress, presetLabel } from './apiEngineRules'
export { API_PRESETS }
import { Badge, Button, Field, Switch, inputCls, useMediaQuery } from '../../components/ui'
import { AdminPageHeader, Loadable, ReauthInput, useAction, useLoad, useReauth } from './common'
import { ENGINE_FAMILY, ProviderAccounts, ProviderLogo, accountsNeedLook, addAccountBelow, useTeamCredentials, type ProviderMark } from './Credentials'
import { ExtLink } from '../../components/integrations/AppDetail'
import { useEngines } from '../../store/engines'
import { enginesChanged } from '../../store/live'
import { technicalEngineState } from './plain'
import { useAdminBar } from './phoneBar'

/** an engine's on / off: its queue (lib/optimistic.ts) */
const engineKey = (id: EngineId) => `engine:${id}:enabled`
const ENGINE_KEYS = (k: string) => k.startsWith('engine:')

export default function Engines() {
  const t = useT()
  const me = useMeStrict()
  const act = useAction()
  const [params] = useSearchParams()
  const state = useLoad(() => api.call(API.engines))
  const tc = useTeamCredentials()
  // a connection added, signed in (also in the browser), checked or removed, here or in another window: the engines'
  // state again (the server dropped its last check), and the accounts list with it when another window changed it
  const reloadEngines = state.reload, reloadAccounts = tc.state.reload
  // (not while a switch is on its way: its answer is the newer list, and this read may be from before it)
  useEffect(() => enginesChanged.on(() => { if (!optimisticPendingKeys(ENGINE_KEYS).length) void reloadEngines(); void reloadAccounts() }), [reloadEngines, reloadAccounts])
  const [checking, setChecking] = useState<EngineId | null>(null)
  const phone = useMediaQuery('(max-width: 767.98px)')

  const check = async (id: EngineId) => {
    setChecking(id)
    const r = await act(() => api.call(API.checkEngine, { params: { id } }))
    setChecking(null)
    if (r && state.data) state.setData({ ...state.data, engines: state.data.engines.map((e) => (e.id === id ? r : e)) })
  }
  // on / off shows at once (lib/optimistic.ts): switching an engine off stops no turn that is running (routes/admin.ts
  // updateEngines; the next turns use the team default); a refusal puts the switch back with one toast
  const toggle = async (id: EngineId, enabled: boolean) => {
    const was = state.data?.engines.find((e) => e.id === id)
    if (!was) return
    const put = (v: boolean) => state.setData((d) => (d ? { ...d, engines: d.engines.map((e) => (e.id === id ? { ...e, enabled: v } : e)) } : d))
    await optimistic({
      key: engineKey(id), from: was.enabled, to: enabled,
      show: put,
      send: () => api.call(API.updateEngines, { body: { enabled: { [id]: enabled } } }),
      confirmed: (r) => r.engines.find((e) => e.id === id)?.enabled ?? enabled,
      // the server's whole answer, but with another engine's switch still on its way as on screen
      settle: (r) => state.setData((d) => ({ ...r, engines: r.engines.map((e) => (e.id !== id && optimisticPending(engineKey(e.id)) ? d?.engines.find((x) => x.id === e.id) ?? e : e)) })),
    })
  }
  // a phone: the engine whose page this is (/admin/providers/<id>); an id this server does not have: the list
  const sub = useParams().sub
  const navigate = useNavigate()
  const engine = phone && sub ? state.data?.engines.find((e) => e.id === sub) : undefined
  const unknown = phone && !!sub && !!state.data && !engine
  useEffect(() => { if (unknown) navigate('/admin/providers', { replace: true }) }, [unknown, navigate])
  useAdminBar(engine?.label ?? null)
  const apiSaved = () => {
    void check('api')
    void useEngines.getState().load(true) // the composer's list
  }
  if (phone && sub) return (
    <>
      <Loadable state={state}>
        {() => engine ? (
          <section aria-labelledby="engine-page-title" data-testid="engine-page" data-engine={engine.id}>
            <h2 id="engine-page-title" className="sr-only">{engine.label}</h2>
            <ul>
              <EngineRow e={engine} page phone accounts={ENGINE_FAMILY[engine.id] && <ProviderAccounts tc={tc} fam={ENGINE_FAMILY[engine.id]!} />} accountsShown owner={isAdmin(me)}
                addBelow={!!ENGINE_FAMILY[engine.id] && addAccountBelow(tc, ENGINE_FAMILY[engine.id]!)}
                initiallyOpen checking={checking === engine.id} onCheck={() => void check(engine.id)} onToggle={(v) => void toggle(engine.id, v)} onApiSaved={apiSaved} />
            </ul>
          </section>
        ) : null}
      </Loadable>
      {tc.dialogs}
    </>
  )

  return (
    <>
      <AdminPageHeader title={t('admin.providers')} desc={t('providers.desc')} testId="engines-header" className="!mb-2" />
      <Loadable state={state}>
        {(d) => (
          <>
            {phone ? (
              // a phone: one row per engine, each opening its own page
              <ul className="divide-y divide-line border-y border-line" data-testid="engine-list">
                {d.engines.map((e) => <EngineLink key={e.id} e={e} look={!!ENGINE_FAMILY[e.id] && accountsNeedLook(tc, ENGINE_FAMILY[e.id]!)} />)}
              </ul>
            ) : <ul className="divide-y divide-line" data-testid="engine-list">
              {d.engines.map((e) => (
                <EngineRow
                  key={e.id}
                  e={e}
                  accounts={ENGINE_FAMILY[e.id] && <ProviderAccounts tc={tc} fam={ENGINE_FAMILY[e.id]!} />}
                  addBelow={!!ENGINE_FAMILY[e.id] && addAccountBelow(tc, ENGINE_FAMILY[e.id]!)}
                  phone={phone}
                  accountsShown={!phone || (!!ENGINE_FAMILY[e.id] && accountsNeedLook(tc, ENGINE_FAMILY[e.id]!))}
                  owner={isAdmin(me)}
                  initiallyOpen={params.get('engine') === e.id}
                  checking={checking === e.id}
                  onCheck={() => void check(e.id)}
                  onToggle={(v) => void toggle(e.id, v)}
                  onApiSaved={apiSaved}
                />
              ))}
            </ul>}
          </>
        )}
      </Loadable>
      {tc.dialogs}
    </>
  )
}

/** The mark an engine's row shows (Credentials.tsx ProviderLogo). */
const ENGINE_MARK: Record<EngineId, ProviderMark> = { 'claude-code': 'claude', codex: 'openai', api: 'api', 'local-claude': 'claude' }

/** The state word of an engine's row and page: an API engine without its settings is "Not set up". */
function engineState(t: ReturnType<typeof useT>, e: EngineStatus): { ok: boolean; text: string } {
  if (e.id === 'api' && e.status === 'not_installed') return { ok: false, text: t('adminux.engines.apiNotSet') }
  // Local Claude Code installs nothing here: "not installed" is a server that can't run it (server admin/engines.ts)
  if (e.id === 'local-claude' && e.status === 'not_installed') return { ok: false, text: t('engines.localClaude.unavailable') }
  // an untested version or a failed lockdown test answers: Connected, as on the row (plain.ts)
  const technical = technicalEngineState(e.status)
  return { ok: e.status === 'ok' || technical, text: t(`engines.status.${technical ? 'ok' : e.status}`) }
}

/** A phone's row of the list: the name, the state (or Off), a chevron; it opens the engine's page. `look`: one of its
 * accounts needs a look (said on the row, the page shows which). */
function EngineLink({ e, look }: { e: EngineStatus; look: boolean }) {
  const t = useT()
  const st = engineState(t, e)
  // opened from the welcome steps: the engine's page keeps their way back (on a phone it is the page's one back)
  const { state } = useLocation()
  return (
    <CompactRow testId="engine-row" data={{ 'data-engine': e.id, 'data-look': look ? 'true' : undefined }} to={`/admin/providers/${e.id}`} state={setupReturnStep(state) ? state : undefined}
      lead={<ProviderLogo mark={ENGINE_MARK[e.id]} small />} title={<span className="text-ink">{e.label}</span>}
      chip={<span className="flex items-center gap-3">
        {e.enabled ? <Badge tone={st.ok && !look ? 'ok' : 'warn'}>{st.text}</Badge> : <span className="text-xs text-faint">{t('appConnectors.off')}</span>}
        <ChevronRight size={16} className="shrink-0 text-faint" aria-hidden />
      </span>} />
  )
}

/** One engine, as quiet as a Team settings row: its mark, its name and one state, the on/off switch on the right; a
 * problem in one line under the name (the fix, never cut). The name opens the rest in place: the longer explanation,
 * the version, how it signs in, every model, when it was checked, Check again and, for the API engine, its form.
 * `accountsShown`: the accounts show under the closed row too. `phone`: a fix that is a command on the server says to do
 * it on a computer. `page`: the engine's own page on a phone, everything open, its name in the bar (the page's own
 * heading is for screen readers). */
function EngineRow({ e, accounts, addBelow = false, accountsShown, phone, page, owner, initiallyOpen, checking, onCheck, onToggle, onApiSaved }: { e: EngineStatus; accounts?: ReactNode; addBelow?: boolean; accountsShown: boolean; phone: boolean; page?: boolean; owner: boolean; initiallyOpen: boolean; checking: boolean; onCheck: () => void; onToggle: (v: boolean) => void; onApiSaved: () => void }) {
  const t = useT()
  const locale = useLocale()
  const [open, setOpen] = useState(initiallyOpen || !!page)
  const details = useId()
  const accountsId = useId()
  // an untested version or a failed lockdown test: it answers, so the row says Connected; the version detail is in
  // Admin › System › Diagnostics (plain.ts)
  const technical = technicalEngineState(e.status)
  const ok = e.status === 'ok' || technical
  // a key-less API engine (Ollama on the server's computer) says so, not "API key" (QA TC-6924)
  // Local Claude Code runs on each person's computer on the Claude Code accounts: none of the server's own sign-in
  // texts are its own (findings of the 0.47.0 walk)
  const lcc = e.id === 'local-claude'
  const lccUnavailable = lcc && e.status === 'not_installed'
  const mode = lcc && e.authMode !== 'managed' ? null : e.authMode === 'api-key' && e.keyless ? [t('engines.api.noKeyNeeded'), e.provider].filter(Boolean).join(' · ')
    : e.authMode === 'api-key' && !e.provider ? t('engines.api.key') : t(`engines.mode.${e.authMode}`, { provider: e.provider ?? '' })
  const checked = e.checkedAt && t('engines.checkedAt', { date: formatDateTime(e.checkedAt, locale) })
  const models = e.models.map((m) => m.label).join(', ')
  // what to know about this engine; the row shows it when opened
  const hint = [e.authMode === 'local-login' && !lcc && (phone ? t('admin.onComputerEngine') : t('engines.localHelp')), e.beta && t('engines.betaHint')].filter(Boolean).join(' ')
  // the API engine is not "installed": it has an address, a model and a key, or not yet. Its form is in the opened row,
  // so the row says "Not set up" and offers to open it (the server's text points "below", where nothing is yet)
  const apiNotSet = e.id === 'api' && e.status === 'not_installed'
  // the team's AI accounts and none of this provider's yet: the server's line points at this page, so say what to do here
  const noAccount = addBelow && e.authMode === 'managed' && e.status === 'not_logged_in'
  return (
    <li className="py-4 max-md:py-2" data-testid="engine-card" data-engine={e.id}>
      <div className="flex items-start gap-3">
        <span hidden={page}><ProviderLogo mark={ENGINE_MARK[e.id]} /></span>
        <div className="min-w-0 flex-1">
          <div className="flex min-h-9 min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <h3 className="text-sm font-medium text-ink" hidden={page}>
              <button
                type="button"
                aria-expanded={open}
                aria-controls={open ? (accounts ? `${details} ${accountsId}` : details) : undefined}
                onClick={() => setOpen(!open)}
                className="-ml-1 inline-flex items-center gap-1 rounded-md px-1 text-left hover:bg-hover max-md:min-h-11"
                data-testid="engine-open"
              >
                <span className="break-words">{e.label}</span>
                <ChevronRight size={14} className={clsx('shrink-0 text-faint transition-transform', open && 'rotate-90')} aria-hidden />
              </button>
            </h3>
            <Badge tone={ok ? 'ok' : 'warn'}>{engineState(t, e).text}</Badge>
          </div>
          {apiNotSet ? (
            owner && !open && (
              <p className="text-sm text-muted" data-testid="engine-detail">
                <button type="button" className="font-medium text-accent-text underline-offset-2 hover:underline" onClick={() => {
                  setOpen(true)
                  // this button goes away with the open row: the keyboard moves on to the form's first field
                  requestAnimationFrame(() => document.getElementById(details)?.querySelector<HTMLElement>('input, select, textarea')?.focus())
                }} data-testid="engine-api-setup">
                  {t('adminux.engines.apiSetUp')}
                </button>
              </p>
            )
          ) : noAccount ? (
            // no account yet: the fix is the Add account button right below, on this very page (QA TC-2838)
            <p className="min-w-0 text-xs break-words text-warn" data-testid="engine-detail">{t('providers.addBelow')}</p>
          ) : e.detail && !technical && !ok && (
            // a problem's line is the fix (a command to run): shown whole, never cut
            <p className="min-w-0 text-xs break-words text-warn" data-testid="engine-detail">{phone && /`[^`]+`/.test(e.detail) ? <span data-testid="engine-on-computer">{t('admin.onComputer')}</span> : <CodeText text={e.detail} />}</p>
          )}
        </div>
        <div className="flex min-h-9 shrink-0 items-center">
          {/* a server where Local Claude Code can never run: nothing to switch on (one that is on can be switched off) */}
          <Switch checked={e.enabled} onChange={onToggle} disabled={lccUnavailable && !e.enabled} label={t('engines.enableNamed', { name: e.label })} hideLabel testId={`engine-switch-${e.id}`} />
        </div>
      </div>
      {(accountsShown || open) && accounts && <div id={accountsId}>{accounts}</div>}
      {open && (
        <div id={details} className="mt-3 space-y-3 pl-12 max-md:pl-0" data-testid="engine-details">
          {lcc && <p className="text-xs leading-relaxed text-muted" data-testid="engine-local-claude">
            {/* what it is, then what its switch means now: off, or on and what it still waits for */}
            {[t('engines.localClaudeHint'), !e.enabled ? !lccUnavailable && t('engines.localClaude.off')
              : !ok && t(lccUnavailable ? 'engines.localClaude.onUnavailable' : e.status === 'not_logged_in' ? 'engines.localClaude.onNoAccount'
                : e.status === 'limited' ? 'engines.localClaude.onLimited' : 'engines.localClaude.onNotReady')].filter(Boolean).join(' ')}
          </p>}
          {e.id === 'api' && <p className="text-xs leading-relaxed text-muted" data-testid="engine-experimental"><span className="font-medium text-warn">{t('engines.experimental')}</span> · {t('engines.experimentalHint')}</p>}
          {e.beta && <p className="text-xs leading-relaxed text-muted" data-testid="engine-beta"><span className="font-medium text-warn">{t('engines.beta')}</span> · {hint}</p>}
          {!e.beta && hint && <p className="text-xs leading-relaxed text-muted">{hint}</p>}
          {ok && e.detail && !technical && <p className="text-xs text-muted" data-testid="engine-ok-detail">{e.detail}</p>}
          {/* a failed check: what the engine printed, for support, closed by default (the line above says what to do) */}
          {e.errorDetail && <SupportDetails text={e.errorDetail} testId="engine-error-detail" />}
          <div className="space-y-0.5 text-xs text-faint">
            <p>{[e.version && `v${e.version}`, mode].filter(Boolean).join(' · ')}</p>
            {models && <p>{t('engines.models', { list: models })}</p>}
            {checked && <p>{checked}</p>}
          </div>
          <Button size="sm" variant="secondary" onClick={onCheck} disabled={checking} data-testid="engine-check">{checking ? t('credentials.checking') : t('engines.check')}</Button>
          {e.id === 'api' && owner && <ApiEngineForm onSaved={onApiSaved} />}
        </div>
      )}
    </li>
  )
}

/** The Model field after the provider changes to `presetId` (QA TC-2440): that provider's own default model, unless the
 * field holds a model the person typed themselves (not empty and not any provider's default), which is kept. Before, an
 * earlier provider's default ("gpt-4.1") stayed when Claude API was picked. */
export function presetModel(current: string, presetId: string): string {
  const p = API_PRESETS.find((x) => x.id === presetId)
  if (!p) return current
  const typed = current.trim()
  return !typed || API_PRESETS.some((x) => x.model === typed) || FORMER_PRESET_MODELS.includes(typed) ? p.model : current
}
/** Defaults the presets had before (a team may have saved one): also replaced when the provider changes */
const FORMER_PRESET_MODELS: readonly string[] = ['gpt-4.1', 'openai/gpt-4.1']

/** Under the API key field: where the chosen provider's keys are made, or that Ollama needs none; nothing for Custom. */
export function ApiKeyHint({ preset }: { preset: string }) {
  const t = useT()
  const p = API_PRESETS.find((x) => x.id === preset)
  if (!p) return null
  const site = p.keys ? new URL(p.keys).host + new URL(p.keys).pathname : null
  return (
    <p className="mt-1 text-xs text-muted" data-testid="api-engine-key-hint">
      {p.keys && site ? <ExtLink href={p.keys} name={t('engines.api.getKeyAt', { site })} testId="api-engine-key-link">{t('engines.api.getKeyAt', { site })}</ExtLink> : t('engines.api.noKeyLocal')}
    </p>
  )
}

/** The team's API engine settings (owner and admins): address, model, display name, key (never shown again once saved). */
function ApiEngineForm({ onSaved }: { onSaved: () => void }) {
  const t = useT()
  const act = useAction()
  const owner = isOwner(useMeStrict())
  const state = useLoad(() => api.call(API.getApiEngine))
  const [form, setForm] = useState<{ baseUrl: string; model: string; label: string; key: string; vision: 'auto' | 'on' | 'off' } | null>(null)
  // my password again, or without one a Google check (common.tsx useReauth)
  const r = useReauth()
  useEffect(() => {
    if (state.data && !form) setForm({ baseUrl: state.data.baseUrl ?? '', model: state.data.model ?? '', label: state.data.label ?? '', key: '', vision: state.data.vision?.choice ?? 'auto' })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.data])
  const preset = API_PRESETS.find((p) => p.baseUrl === form?.baseUrl)?.id ?? 'custom'
  // "Reads pictures": only for the saved model, and only while its server does not say (server engine/api-vision.ts)
  const askVision = !!form && state.data?.vision?.detected === null && form.baseUrl.trim() === state.data.baseUrl && form.model.trim() === state.data.model
  const save = async (key?: string | null) => {
    if (!form) return
    // in the press: for an account without a password this opens the Google window
    const p = await r.proof()
    if (!p) return
    const out = await act(() => api.call(API.putApiEngine, { body: { baseUrl: form.baseUrl.trim(), model: form.model.trim(), label: form.label.trim() || undefined, ...(key !== undefined ? { key } : {}), ...(askVision ? { vision: form.vision === 'auto' ? null : form.vision } : {}), ...p } }), t('common.saved'))
    if (out) { state.setData(out); setForm({ ...form, key: '' }); r.setPw(''); onSaved() }
  }
  return (
    <div className="rounded-xl border border-line p-4">
      <h4 className="text-title-sm font-semibold">{t('engines.api.title')}</h4>
      <p className="mt-0.5 mb-3 text-xs text-muted">{t('engines.api.desc')}</p>
      {form && (
        <div className="grid gap-3 sm:grid-cols-2" data-testid="api-engine-form">
          <Field label={t('engines.api.preset')}>
            <select className={inputCls} value={preset} onChange={(e) => {
              const p = API_PRESETS.find((x) => x.id === e.target.value)
              if (p) setForm({ ...form, baseUrl: p.baseUrl, model: presetModel(form.model, p.id), label: presetLabel(form.label, { model: form.model, from: preset, to: p.id }) })
            }}>
              {API_PRESETS.map((p) => {
                const ownerOnly = !owner && ownerOnlyAddress(p.baseUrl)
                // Ollama runs on the server's own computer: a Mac, Linux or Windows (WSL) one, in the person's words
                const name = p.id === 'ollama' ? t('engines.api.preset.ollama') : p.label
                return <option key={p.id} value={p.id} disabled={ownerOnly}>{ownerOnly ? t('engines.api.ownerOnlyOption', { name }) : name}</option>
              })}
              <option value="custom">{t('engines.api.custom')}</option>
            </select>
          </Field>
          <Field label={t('engines.api.baseUrl')}>
            <input className={inputCls} value={form.baseUrl} onChange={(e) => setForm({ ...form, baseUrl: e.target.value })} placeholder="https://…/v1" />
            {!owner && ownerOnlyAddress(form.baseUrl) && <p className="mt-1 text-xs text-muted" data-testid="api-engine-owner-only">{t('engines.api.ownerOnlyHint')}</p>}
          </Field>
          <Field label={t('engines.api.model')}>
            <input className={inputCls} value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} />
          </Field>
          <Field label={t('engines.api.label')}>
            <input className={inputCls} value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} placeholder={form.model} maxLength={40} />
          </Field>
          <div>
            <Field label={t('engines.api.key')}>
              <input type="password" autoComplete="off" className={inputCls} value={form.key} onChange={(e) => setForm({ ...form, key: e.target.value })} placeholder={state.data?.hasKey ? t('engines.api.keyKeep') : 'sk-…'} />
            </Field>
            <ApiKeyHint preset={preset} />
          </div>
          {askVision && (
            <div>
              <Field label={t('engines.api.vision')}>
                <select className={inputCls} value={form.vision} onChange={(e) => setForm({ ...form, vision: e.target.value as 'auto' | 'on' | 'off' })} data-testid="api-engine-vision">
                  <option value="auto">{t('engines.api.visionUnknown')}</option>
                  <option value="on">{t('engines.api.visionOn')}</option>
                  <option value="off">{t('engines.api.visionOff')}</option>
                </select>
              </Field>
              <p className="mt-1 text-xs text-muted">{t('engines.api.visionHint')}</p>
            </div>
          )}
          {r.google ? (
            <div className="sm:col-span-2"><ReauthInput r={r} autoFocus={false} /></div>
          ) : (
            <Field label={t('credentials.reauth')}>
              <input type="password" autoComplete="current-password" className={inputCls} value={r.pw} onChange={(e) => r.setPw(e.target.value)} data-testid="api-engine-password" />
            </Field>
          )}
          <div className="flex items-end gap-2">
            <Button disabled={!form.baseUrl.trim() || !form.model.trim() || !r.ready || r.waiting} onClick={() => void save(apiSaveKey({ typed: form.key, savedBaseUrl: state.data?.baseUrl ?? null, baseUrl: form.baseUrl, hasKey: !!state.data?.hasKey }))}>{t('engines.api.save')}</Button>
            {state.data?.hasKey && <Button variant="ghost" disabled={!r.ready || r.waiting} onClick={() => void save(null)}>{t('engines.api.keyRemove')}</Button>}
          </div>
        </div>
      )}
    </div>
  )
}

/** A server line with a command in backticks ("Run `codex login --device-auth` on the server Mac"): the command shown as
 * code, without the backticks. */
function CodeText({ text }: { text: string }) {
  return (
    <>
      {text.split(/(`[^`]+`)/).map((part, i) =>
        /^`[^`]+`$/.test(part) ? (
          <code key={i} className="rounded bg-subtle px-1 font-mono text-[0.95em] text-ink select-all max-md:text-[1em]">
            {part.slice(1, -1)}
          </code>
        ) : (
          part
        ),
      )}
    </>
  )
}
