// Admin › Connected apps › CLI tools (docs/AGENTS/plan/20261211-0342-team-cli-admin.md; shared/src/api/team-cli.ts):
// the programs (GitHub CLI, Cloudflare Wrangler, Supabase CLI) the AI runs on the team server with a token an owner or
// admin adds, for the people the admin picks. Three parts, kept lean:
// - **the section** on the Connected apps list (TeamCliSection): one labelled row per tool with its state, and one
//   "Add a CLI tool" text action; a server that cannot run them says why in one line and offers no Add;
// - **the add page** (/admin/connectors/cli/add, TeamCliAddPage): pick a tool, then on the same page the vendor's token
//   recipe in plain words with its page linked, the token (a password field, sealed in this browser), the plain value
//   (Cloudflare's account ID), who may use it (the connections' AccessPicker), the "runs as this token" line, Add;
// - **the tool page** (/admin/connectors/cli/<id>, TeamCliToolPage): labelled rows: state (Try again after a failed
//   install), version (Update when the catalog's differs), who may use it (Change), the last run, Test (the check
//   command's cleaned output), Replace token (tried with the check command before it is saved), Remove (a confirm).
// Left out on purpose: the last 50 runs (the audit screen has every run), the allowed commands list, sizes.
import { destructive } from '../../lib/destructive'
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { Check, ExternalLink, Loader2, Plus, TriangleAlert } from 'lucide-react'
import { ApiError, type Group, type IntegrationAccess, type TeamCliAdminList, type TeamCliAdminTool, type TeamCliCatalogItem, type TeamCliCheck, type TeamCliToolId, type TeamCliUnavailable, type User } from '@mycel/shared/api'
import { api, API, errorText } from '../../lib/api'
import { canSeal, sealSecret } from '../../lib/seal'
import { formatDateTime } from '../../lib/format'
import { aiName } from '../../lib/tabs'
import { useLocale, useT, type MessageKey } from '../../i18n'
import { Button, Field, inputCls } from '../ui'
import { AppDetail } from './AppDetail'
import { AccessPicker, TEAM_DEFAULT_ACCESS } from './IntegrationDialog'
import { ConnectionRow, connectionLogo } from './ConnectionRow'
import { LogoTile } from './ConnectorsView'
import { isEmptyAccess } from '../../lib/integrations'
import { SettingRow, SettingsSection } from '../../pages/admin/common'
import { toast } from '../../store/ui'

export const CLI_PATH = '/admin/connectors/cli'
export const CLI_ADD_PATH = `${CLI_PATH}/add`
const LOGO: Record<TeamCliToolId, string> = { gh: 'github', wrangler: 'cloudflare', supabase: 'supabase', vercel: 'vercel' }
export const cliLogo = (id: TeamCliToolId) => `/icons/connectors/${LOGO[id]}.svg`
/** what each tool is for, in a line */
export const cliLine = (id: TeamCliToolId): MessageKey => `teamCli.line.${id}` as MessageKey
/** the vendor's page where its token is made */
const TOKEN_PAGE: Partial<Record<TeamCliToolId, string>> = {
  gh: 'https://github.com/settings/personal-access-tokens/new',
  wrangler: 'https://dash.cloudflare.com/profile/api-tokens',
  supabase: 'https://supabase.com/dashboard/account/tokens',
}
const RECIPE_STEPS: Partial<Record<TeamCliToolId, number>> = { gh: 5, wrangler: 5, supabase: 3 }
const UNAVAILABLE: Record<TeamCliUnavailable, MessageKey> = { flag: 'teamCli.unavailable.flag', off: 'teamCli.unavailable.off', platform: 'teamCli.unavailable.platform' }
const REFUSAL: Record<string, MessageKey> = {
  not_shipped: 'teamCli.err.notShipped', exists: 'teamCli.err.exists', busy: 'teamCli.err.busy', token_line: 'teamCli.err.tokenLine', plain: 'teamCli.err.plain', not_found: 'teamCli.err.notFound',
}

/** an admin action's refusal in words: the server's reason, the server that cannot run tools, else the usual text */
function refusalText(t: ReturnType<typeof useT>, e: unknown, locale: ReturnType<typeof useLocale>): string {
  if (e instanceof ApiError) {
    const r = e.body.params?.reason
    if (r === 'unavailable') { const why = e.body.params?.why; return t(UNAVAILABLE[why as TeamCliUnavailable] ?? 'teamCli.unavailable.platform') }
    if (typeof r === 'string' && REFUSAL[r]) return t(REFUSAL[r])
  }
  return errorText(e, locale, t('error.network'))
}

/** The admin list, read again every 2 s while a tool installs. Fails quietly to null on an older server (no section). */
export function useTeamCli() {
  const [data, setData] = useState<TeamCliAdminList | null>(null)
  const reload = useCallback(async () => { try { setData(await api.call(API.teamCliTools)) } catch { setData((d) => d) } }, [])
  useEffect(() => { void reload() }, [reload])
  const installing = !!data?.tools.some((x) => x.state === 'installing')
  const was = useRef(false)
  useEffect(() => {
    if (!installing) {
      // an install just ended: the token's first try comes a moment later (routes/team-cli.ts addChecks)
      if (!was.current) return
      was.current = false
      const a = setTimeout(() => void reload(), 3000), b = setTimeout(() => void reload(), 10000)
      return () => { clearTimeout(a); clearTimeout(b) }
    }
    was.current = true
    const id = setInterval(() => void reload(), 2000)
    return () => clearInterval(id)
  }, [installing, reload])
  const replace = (x: TeamCliAdminTool) => setData((d) => (d ? { ...d, tools: d.tools.some((y) => y.id === x.id) ? d.tools.map((y) => (y.id === x.id ? x : y)) : [...d.tools, x] } : d))
  const drop = (id: TeamCliToolId) => setData((d) => (d ? { ...d, tools: d.tools.filter((y) => y.id !== id) } : d))
  return { data, reload, replace, drop }
}
export type TeamCli = ReturnType<typeof useTeamCli>

/** One status on a row's right: Ready, Installing…, Couldn't install. */
function StateLine({ x, off }: { x: Pick<TeamCliAdminTool, 'state'>; off?: boolean }) {
  const t = useT()
  // the server cannot run it now (the team's dev environment off): installed, not running
  if (x.state === 'ready' && off) return <span className="text-xs text-muted" data-testid="team-cli-state">{t('appConnectors.off')}</span>
  if (x.state === 'ready') return <span className="flex items-center gap-1 text-xs text-muted" data-testid="team-cli-state"><Check size={14} className="text-ok" aria-hidden /> {t('teamCli.state.ready')}</span>
  if (x.state === 'installing' || x.state === 'removing') return <span className="flex items-center gap-1 text-xs text-muted" role="status" data-testid="team-cli-state"><Loader2 size={12} className="animate-spin" aria-hidden /> {t(x.state === 'installing' ? 'teamCli.state.installing' : 'teamCli.state.removing')}</span>
  return <span className="flex items-center gap-1 text-xs text-warn" data-testid="team-cli-state"><TriangleAlert size={13} aria-hidden /> {t('teamCli.state.failed')}</span>
}

/** "Everyone", or the names of the groups and people (or "Nobody can use it yet") */
function whoText(t: ReturnType<typeof useT>, a: IntegrationAccess, groups: Group[], users: User[]): string {
  if (a.everyone) return t('integrations.access.everyone')
  if (isEmptyAccess(a)) return t('integrations.users.nobody')
  return [...a.groups.map((id) => groups.find((g) => g.id === id)?.name ?? '?'), ...a.users.map((id) => users.find((u) => u.id === id)?.name ?? '?')].join(', ')
}

/** The section on the Connected apps list. Hidden on an older server. */
export function TeamCliSection({ cli, groups, users, onOpen, onAdd, q }: { cli: TeamCli; groups: Group[]; users: User[]; onOpen: (id: TeamCliToolId) => void; onAdd: () => void; q: string }) {
  const t = useT()
  const headingId = useId()
  const d = cli.data
  if (!d) return null
  const shown = d.tools.filter((x) => !q || `${x.name} ${x.vendor}`.toLowerCase().includes(q.toLowerCase()))
  if (q && !shown.length) return null
  const canAdd = !d.unavailable && d.catalog.some((c) => !d.tools.some((x) => x.id === c.id))
  return (
    <section aria-labelledby={headingId} data-testid="team-cli" data-unavailable={d.unavailable ?? undefined}>
      <div className="mb-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 id={headingId} className="text-title-sm font-semibold">{t('teamCli.title')}</h3>
        {canAdd && (
          <button type="button" className="touch-hit ml-auto inline-flex items-center gap-1 text-sm font-medium text-accent-text hover:underline max-md:min-h-11" onClick={onAdd} data-testid="team-cli-add">
            <Plus size={15} aria-hidden /> {t('teamCli.add')}
          </button>
        )}
      </div>
      <p className="text-sm text-muted" data-testid="team-cli-desc">{d.unavailable ? t(UNAVAILABLE[d.unavailable]) : t('teamCli.desc', { ai: aiName(t) })}</p>
      {shown.length > 0 && (
        <ul className="mt-2" data-testid="team-cli-list">
          {shown.map((x) => (
            <ConnectionRow key={x.id} testId="team-cli-row" data={{ 'data-id': x.id, 'data-state': x.state }} className="border-b border-line last:border-b-0" onOpen={() => onOpen(x.id)} openTestId="team-cli-open"
              logo={<LogoTile src={cliLogo(x.id)} className={connectionLogo} />} name={x.name}
              line={t('teamCli.rowLine', { who: whoText(t, x.access, groups, users) })} lineTone={isEmptyAccess(x.access) ? 'warn' : 'muted'}
              end={<StateLine x={x} off={!!d.unavailable} />} />
          ))}
        </ul>
      )}
    </section>
  )
}

/** The vendor's recipe for a limited token, in plain words, with its page linked. */
function Recipe({ id, name }: { id: TeamCliToolId; name: string }) {
  const t = useT()
  const n = RECIPE_STEPS[id] ?? 0
  const page = TOKEN_PAGE[id]
  return (
    <div className="space-y-2 rounded-xl bg-subtle px-4 py-3.5" data-testid="team-cli-recipe">
      <p className="text-sm font-medium text-ink">{t('teamCli.recipe.title', { vendor: name })}</p>
      <ol className="list-decimal space-y-1.5 pl-5 text-sm leading-relaxed text-ink/90 marker:text-faint">
        {Array.from({ length: n }, (_, i) => <li key={i}>{t(`teamCli.recipe.${id}.${i + 1}` as MessageKey)}</li>)}
      </ol>
      {id === 'supabase' && <p className="flex items-start gap-2 text-sm text-warn" data-testid="team-cli-recipe-warn"><TriangleAlert size={14} className="mt-0.5 shrink-0" aria-hidden />{t('teamCli.recipe.supabase.warn')}</p>}
      {page && (
        <a href={page} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm font-medium text-accent-text hover:underline max-md:min-h-11" data-testid="team-cli-recipe-link">
          {t('teamCli.recipe.open', { vendor: name })} <ExternalLink size={13} aria-hidden />
        </a>
      )}
    </div>
  )
}

/** Seal a token for the server ('integration.secret'). */
async function sealed(token: string) {
  const key = await api.call(API.sealingKey)
  return sealSecret(key, token.trim(), 'integration.secret')
}

/** The add page: pick a tool, then its recipe, the token, the plain value, who may use it, Add. */
export function TeamCliAddPage({ cli, groups, users, me, initial, onAdded }: { cli: TeamCli; groups: Group[]; users: User[]; me: { id: string; groupIds: string[] }; initial: TeamCliToolId | null; onAdded: (x: TeamCliAdminTool) => void }) {
  const t = useT(), locale = useLocale()
  const d = cli.data
  const left = useMemo(() => (d?.catalog ?? []).filter((c) => !d?.tools.some((x) => x.id === c.id)), [d])
  const [pick, setPick] = useState<TeamCliToolId | null>(initial)
  const chosen: TeamCliCatalogItem | undefined = left.find((c) => c.id === pick) ?? (left.length === 1 ? left[0] : undefined)
  const [token, setToken] = useState('')
  const [plain, setPlain] = useState<Record<string, string>>({})
  const [access, setAccess] = useState<IntegrationAccess>(TEAM_DEFAULT_ACCESS)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const pickName = useId()
  if (!d) return null
  const add = async () => {
    if (!chosen) return
    setBusy(true); setError(null)
    try {
      const x = await api.call(API.addTeamCliTool, { body: { tool: chosen.id, token: await sealed(token), plain: Object.fromEntries(Object.entries(plain).filter(([, v]) => v.trim())), access } })
      setToken('')
      onAdded(x)
    } catch (e) { setError(refusalText(t, e, locale)) } finally { setBusy(false) }
  }
  const ready = !!chosen && !!token.trim() && !/[\r\n]/.test(token) && chosen.plainFields.every((f) => !!plain[f]?.trim()) && !isEmptyAccess(access)
  return (
    <AppDetail embedded list={{ to: '/admin/connectors', name: t('admin.integrations') }} testId="team-cli-add-page" state={chosen?.id ?? 'pick'}
      logo={chosen ? cliLogo(chosen.id) : null} name={chosen ? t('teamCli.addTitle', { name: chosen.name }) : t('teamCli.add')} byLine={t('teamCli.desc', { ai: aiName(t) })} tools={[]}>
      {d.unavailable ? <p className="text-sm text-warn" role="note" data-testid="team-cli-unavailable">{t(UNAVAILABLE[d.unavailable])}</p> : !left.length ? (
        <p className="text-sm text-muted" data-testid="team-cli-all-added">{t('teamCli.allAdded')}</p>
      ) : (
        <div className="space-y-6">
          {left.length > 1 && (
            <fieldset data-testid="team-cli-pick">
              <legend className="mb-2 text-label font-medium text-ink">{t('teamCli.pick')}</legend>
              <div className="grid gap-2 sm:grid-cols-3">
                {left.map((c) => (
                  <label key={c.id} className={`flex cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5 hover:bg-hover has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent ${chosen?.id === c.id ? 'border-accent bg-accent-soft' : 'border-line'}`} data-testid="team-cli-pick-item" data-id={c.id}>
                    <input type="radio" className="sr-only" name={pickName} checked={chosen?.id === c.id} onChange={() => { setPick(c.id); setPlain({}); setError(null) }} />
                    <LogoTile src={cliLogo(c.id)} className="size-9 rounded-lg p-1.5" />
                    <span className="min-w-0">
                      <span className="block text-sm font-medium text-ink">{c.name}</span>
                      <span className="block text-xs text-muted">{c.vendor}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          {chosen && (
            <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); if (ready && !busy) void add() }} data-testid="team-cli-form">
              <p className="text-sm text-muted">{t(cliLine(chosen.id))}</p>
              <Recipe id={chosen.id} name={chosen.vendor} />
              <Field label={t('teamCli.token', { vendor: chosen.vendor })} hint={t('teamCli.runsAs', { ai: aiName(t) })}>
                <input type="password" autoComplete="off" spellCheck={false} className={inputCls} value={token} onChange={(e) => setToken(e.target.value)} data-testid="team-cli-token" />
              </Field>
              {chosen.plainFields.map((f) => (
                <Field key={f} label={t(`teamCli.plain.${f}` as MessageKey)} hint={t(`teamCli.plain.${f}.hint` as MessageKey)}>
                  <input className={inputCls} value={plain[f] ?? ''} maxLength={128} spellCheck={false} onChange={(e) => setPlain((p) => ({ ...p, [f]: e.target.value }))} data-testid="team-cli-plain" data-name={f} />
                </Field>
              ))}
              <AccessPicker value={access} onChange={setAccess} groups={groups} users={users} me={me} legend={t('teamCli.who')} note={t('teamCli.whoNote', { ai: aiName(t) })} />
              {!canSeal() && <p className="text-sm text-warn" role="note">{t('teamCli.needsHttps')}</p>}
              {error && <p role="alert" className="text-sm text-danger" data-testid="team-cli-error">{error}</p>}
              <div className="flex justify-end max-sm:[&>button]:w-full">
                <Button type="submit" variant="primary" busy={busy} disabled={!ready || busy || !canSeal()} data-testid="team-cli-submit">{t('teamCli.addButton')}</Button>
              </div>
            </form>
          )}
        </div>
      )}
    </AppDetail>
  )
}

/** The check command's output, as it printed it (cleaned of the token on the server). */
function CheckOutput({ r, bare }: { r: TeamCliCheck; bare?: boolean }) {
  const t = useT()
  const text = r.output || r.refused || ''
  return (
    <div className="mt-2 space-y-1.5" data-testid="team-cli-check" data-ok={r.ok ? 'true' : 'false'}>
      {!bare && <p className={`flex items-center gap-1.5 text-sm ${r.ok ? 'text-ok' : 'text-warn'}`} role="status">
        {r.ok ? <Check size={14} aria-hidden /> : <TriangleAlert size={14} aria-hidden />} {t(r.ok ? 'teamCli.test.ok' : 'teamCli.test.failed')}
      </p>}
      {text && <pre className="max-h-56 overflow-auto rounded-lg bg-subtle px-3 py-2 font-mono text-xs leading-relaxed break-words whitespace-pre-wrap text-ink/90" data-testid="team-cli-check-output">{text}</pre>}
    </div>
  )
}

/** the heading over a check result: tried right after the add, with a new token, or a Test press */
const RESULT_HEADING: Record<'add' | 'replace' | 'test', MessageKey> = { add: 'teamCli.addCheck', replace: 'teamCli.result.replace', test: 'teamCli.result.test' }

/** The tool page: labelled rows, one action each. */
export function TeamCliToolPage({ cli, x, groups, users, me }: { cli: TeamCli; x: TeamCliAdminTool; groups: Group[]; users: User[]; me: { id: string; groupIds: string[] } }) {
  const t = useT(), locale = useLocale()
  const navigate = useNavigate()
  const unavailable = cli.data?.unavailable ?? null
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  // the check result shown: the latest of this page's Test or new token, else the one tried right after the add
  const [result, setResult] = useState<{ kind: 'test' | 'replace'; r: TeamCliCheck } | null>(null)
  const [replacing, setReplacing] = useState(false)
  const [token, setToken] = useState('')
  const [replaced, setReplaced] = useState<TeamCliCheck | null>(null)
  const [editWho, setEditWho] = useState(false)
  const [access, setAccess] = useState<IntegrationAccess>(x.access)
  const params = { tool: x.id }
  const run = async (what: string, fn: () => Promise<void>) => {
    setBusy(what); setError(null)
    try { await fn() } catch (e) { setError(refusalText(t, e, locale)) } finally { setBusy(null) }
  }
  const install = () => run('install', async () => { cli.replace(await api.call(API.installTeamCliTool, { params })) })
  const test = () => run('test', async () => { setResult({ kind: 'test', r: await api.call(API.testTeamCliTool, { params }) }); void cli.reload() })
  const replaceToken = () => run('token', async () => {
    const r = await api.call(API.replaceTeamCliToken, { params, body: { token: await sealed(token) } })
    setReplaced(r)
    if (r.ok) { setResult({ kind: 'replace', r }); setToken(''); setReplacing(false); toast({ level: 'success', text: t('teamCli.token.saved') }) }
    void cli.reload()
  })
  const saveWho = () => run('who', async () => { cli.replace(await api.call(API.setTeamCliAccess, { params, body: { access } })); setEditWho(false) })
  // through the one destructive path (lib/destructive.ts): its confirm stays, because removing deletes the team's sealed
  // token and every person's Always for the tool, which no undo can bring back
  const remove = async () => {
    setBusy('remove'); setError(null)
    try {
      await destructive({
        confirm: { title: t('teamCli.removeTitle', { name: x.name }), body: t('teamCli.removeBody', { vendor: x.vendor }), confirm: t('teamCli.remove') },
        run: async () => { await api.call(API.removeTeamCliTool, { params }); return true },
        done: () => { cli.drop(x.id); navigate('/admin/connectors'); return { text: t('teamCli.removed', { name: x.name }), level: 'success' } },
      })
    } catch (e) { setError(refusalText(t, e, locale)) } finally { setBusy(null) }
  }
  const shown = result ?? (x.addCheck ? { kind: 'add' as const, r: x.addCheck } : null)
  const newer = !!x.catalogVersion && x.catalogVersion !== x.version
  const working = x.state === 'installing' || x.state === 'removing'
  const runs = !unavailable && x.state === 'ready' && !newer
  const last = x.lastRun
  return (
    <AppDetail embedded list={{ to: '/admin/connectors', name: t('admin.integrations') }} testId="team-cli-page" state={x.state}
      logo={cliLogo(x.id)} name={x.name} byLine={t(cliLine(x.id))} tools={[]} actions={<StateLine x={x} off={!!unavailable} />}
      status={<>
        {unavailable && <p className="text-sm text-warn" role="note" data-testid="team-cli-unavailable">{t(UNAVAILABLE[unavailable])}</p>}
        {/* "Try again" only where it can run: a server that cannot run tools says why above, and the error alone here */}
        {x.state === 'failed' && <p className="text-sm text-warn" role="note" data-testid="team-cli-failed">{!unavailable && t('teamCli.failedLine')}{x.error && <span className={`block font-mono text-xs break-words text-muted ${unavailable ? '' : 'mt-1'}`}>{x.error}</span>}</p>}
        {error && <p role="alert" className="text-sm text-danger" data-testid="team-cli-error">{error}</p>}
      </>}>
      <div className="border-t border-line" data-testid="team-cli-settings">
        <SettingsSection title={t('connectors.teamSettings')}>
          <SettingRow heading title={t('teamCli.runsAsTitle')} desc={x.addedBy ? t('teamCli.runsAsLine', { vendor: x.vendor, name: x.addedBy.name }) : t('teamCli.runsAsLineGone', { vendor: x.vendor })} testId="team-cli-runs-as"
            control={runs && !replacing ? <Button size="sm" onClick={() => { setReplacing(true); setReplaced(null) }} data-testid="team-cli-replace">{t('teamCli.token.replace')}</Button> : undefined}
            below={replacing ? (
              <form className="mt-3 space-y-3" onSubmit={(e) => { e.preventDefault(); if (token.trim() && !busy) void replaceToken() }} data-testid="team-cli-replace-form">
                <Recipe id={x.id} name={x.vendor} />
                <Field label={t('teamCli.token.new', { vendor: x.vendor })} hint={t('teamCli.token.newHint')}>
                  <input type="password" autoComplete="off" spellCheck={false} className={inputCls} value={token} onChange={(e) => setToken(e.target.value)} data-testid="team-cli-replace-token" />
                </Field>
                <div className="flex flex-wrap justify-end gap-2">
                  <Button type="button" onClick={() => { setReplacing(false); setToken(''); setReplaced(null) }} data-testid="team-cli-replace-cancel">{t('common.cancel')}</Button>
                  <Button type="submit" variant="primary" busy={busy === 'token'} disabled={!token.trim() || /[\r\n]/.test(token) || busy !== null || !canSeal()} data-testid="team-cli-replace-save">{t('teamCli.token.tryAndSave')}</Button>
                </div>
                {replaced && !replaced.ok && <><p className="text-sm text-warn" role="alert" data-testid="team-cli-replace-kept">{t('teamCli.token.kept')}</p><CheckOutput r={replaced} bare /></>}
              </form>
            ) : undefined} />
          <SettingRow heading title={t('teamCli.who')} desc={whoText(t, x.access, groups, users)} descError={isEmptyAccess(x.access)} testId="team-cli-who"
            control={!editWho ? <Button size="sm" onClick={() => { setAccess(x.access); setEditWho(true) }} data-testid="team-cli-who-change">{t('teamCli.change')}</Button> : undefined}
            below={editWho ? (
              <div className="mt-3 space-y-3">
                <AccessPicker value={access} onChange={setAccess} groups={groups} users={users} me={me} legend={t('teamCli.who')} note={t('teamCli.whoNote', { ai: aiName(t) })} />
                <div className="flex flex-wrap justify-end gap-2">
                  <Button onClick={() => setEditWho(false)}>{t('common.cancel')}</Button>
                  <Button variant="primary" busy={busy === 'who'} disabled={busy !== null || isEmptyAccess(access)} onClick={() => void saveWho()} data-testid="team-cli-who-save">{t('common.save')}</Button>
                </div>
              </div>
            ) : undefined} />
          <SettingRow heading title={t('teamCli.version')} testId="team-cli-version"
            desc={<span className="tabular-nums">{newer ? t('teamCli.versionNewer', { version: x.version, next: x.catalogVersion! }) : x.version}</span>}
            control={!working && !unavailable && (newer || x.state === 'failed') ? (
              <Button size="sm" variant={newer ? 'primary' : 'secondary'} busy={busy === 'install'} disabled={busy !== null} onClick={() => void install()} data-testid="team-cli-install">
                {newer ? t('teamCli.update', { next: x.catalogVersion! }) : t('teamCli.tryAgain')}
              </Button>
            ) : undefined} />
          <SettingRow heading title={t('teamCli.lastRun')} testId="team-cli-last-run"
            desc={last ? <><span className="font-mono text-xs break-all">{last.command}</span><span className="block">{t(last.refused ? 'teamCli.lastRunRefused' : last.exit === 0 ? 'teamCli.lastRunOk' : 'teamCli.lastRunFailed', { name: last.by ?? t('teamCli.someone'), when: formatDateTime(last.at, locale) })}</span></> : t('teamCli.lastRunNone')}
            control={runs ? <Button size="sm" busy={busy === 'test'} disabled={busy !== null} onClick={() => void test()} data-testid="team-cli-test">{t('teamCli.test')}</Button> : undefined}
            below={shown ? (
              <div data-testid="team-cli-result" data-kind={shown.kind}>
                <p className="mt-2 text-xs text-muted">{t(RESULT_HEADING[shown.kind])}</p>
                <CheckOutput r={shown.r} />
              </div>
            ) : undefined} />
        </SettingsSection>
      </div>
      <div className="border-t border-line pt-5">
        <Button variant="danger" size="sm" busy={busy === 'remove'} disabled={busy !== null || x.state === 'removing'} onClick={() => void remove()} data-testid="team-cli-remove">{t('teamCli.remove')}</Button>
        <p className="mt-2 text-xs text-muted">{t('teamCli.removeHint')}</p>
      </div>
    </AppDetail>
  )
}

/** a tool's page, or the list when it is gone */
export function TeamCliPage({ cli, id, ...rest }: { cli: TeamCli; id: string; groups: Group[]; users: User[]; me: { id: string; groupIds: string[] } }): ReactNode {
  const x = cli.data?.tools.find((y) => y.id === id)
  if (!cli.data) return null
  if (!x) return null
  return <TeamCliToolPage cli={cli} x={x} {...rest} />
}
