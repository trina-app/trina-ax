// Admin › Company agent: whether the AI apps people connect over the MCP connector may ask the team's own AI (tools
// ask / ask_result, server/src/connectors/remote-mcp/agent/, docs/decisions/20261221-mcp-agent-ask.md). Off by default.
// The switch saves at once; the rules (quota, blocked words, policy) and the decision model's mode and threshold save
// together; the decision model's key is saved or removed on its own and is never shown back. Below: the questions that
// wait for an admin (Allow / Refuse), then the last decided ones.
import { useState } from 'react'
import { COMPANY_AGENT, type CompanyAgentAskT, type CompanyAgentInfoT } from '@mycel/shared/api'
import { api } from '../../lib/api'
import { formatDateTime } from '../../lib/format'
import { useLocale, useT } from '../../i18n'
import { Badge, Button, Field, inputCls, Switch } from '../../components/ui'
import { AdminPageHeader, Card, Loadable, SettingRow, useAction, useActionOk, useLoad } from './common'

type Mode = CompanyAgentInfoT['jev']['mode']
const MODES: { id: Mode; label: 'companyAgent.modeOff' | 'companyAgent.modeLog' | 'companyAgent.modeEnforce' }[] = [
  { id: 'off', label: 'companyAgent.modeOff' }, { id: 'log', label: 'companyAgent.modeLog' }, { id: 'enforce', label: 'companyAgent.modeEnforce' },
]

export default function CompanyAgent() {
  const t = useT()
  const info = useLoad(() => api.call(COMPANY_AGENT.getCompanyAgent))
  const asks = useLoad(() => api.call(COMPANY_AGENT.listCompanyAgentAsks))
  return (
    <>
      <AdminPageHeader title={t('admin.companyAgent')} desc={t('companyAgent.desc')} testId="company-agent-header" />
      <Loadable state={info} lines={6}>
        {(d) => <Settings info={d} onSaved={(v) => info.setData(v)} reload={info.reload} />}
      </Loadable>
      <Loadable state={asks} lines={3}>
        {(d) => <Asks items={d.items} onDecided={() => { void asks.reload(); void info.reload() }} />}
      </Loadable>
    </>
  )
}

function Settings({ info, onSaved, reload }: { info: CompanyAgentInfoT; onSaved: (v: CompanyAgentInfoT) => void; reload: () => Promise<void> }) {
  const t = useT()
  const act = useAction(), actOk = useActionOk()
  const [busy, setBusy] = useState<string | null>(null)
  const [quota, setQuota] = useState(String(info.quotaPerHour))
  const [words, setWords] = useState(info.blockedWords.join('\n'))
  const [policy, setPolicy] = useState(info.policy)
  const [mode, setMode] = useState<Mode>(info.jev.mode)
  const [threshold, setThreshold] = useState(String(Math.round(info.jev.threshold * 100)))
  const [key, setKey] = useState('')

  const run = async (what: string, fn: () => Promise<void>) => {
    if (busy) return
    setBusy(what)
    try { await fn() } finally { setBusy(null) }
  }
  const toggle = (enabled: boolean) => run('switch', async () => {
    const v = await act(() => api.call(COMPANY_AGENT.updateCompanyAgent, { body: { enabled } }))
    if (v) onSaved(v)
  })
  const quotaN = Number(quota), thresholdN = Number(threshold)
  const valid = Number.isInteger(quotaN) && quotaN >= 1 && quotaN <= 1000 && Number.isFinite(thresholdN) && thresholdN >= 0 && thresholdN <= 100 && threshold.trim() !== ''
  const save = () => run('save', async () => {
    const blockedWords = [...new Set(words.split('\n').map((w) => w.trim()).filter(Boolean))]
    const v = await act(() => api.call(COMPANY_AGENT.updateCompanyAgent, { body: { quotaPerHour: quotaN, blockedWords, policy, jev: { mode, threshold: thresholdN / 100 } } }), t('common.saved'))
    if (v) onSaved(v)
  })
  const saveKey = () => run('key', async () => {
    if (await actOk(() => api.call(COMPANY_AGENT.setCompanyAgentJevKey, { body: { key: key.trim() } }), t('common.saved'))) { setKey(''); await reload() }
  })
  // no confirm (no new ones: docs/decisions/20261123-do-then-undo.md); a removed key is pasted again
  const removeKey = () => run('key', async () => {
    if (await actOk(() => api.call(COMPANY_AGENT.deleteCompanyAgentJevKey))) await reload()
  })

  return (
    <div data-testid="company-agent" data-enabled={String(info.enabled)}>
      <Card testId="company-agent-switch-card">
        <SettingRow id="company-agent-switch" title={t('companyAgent.switch')} desc={t('companyAgent.switchDesc')} inline
          control={<Switch id="company-agent-switch" external checked={info.enabled} disabled={!!busy} onChange={(v) => void toggle(v)} label={t('companyAgent.switch')} describedBy="company-agent-switch-desc" testId="company-agent-switch" />} />
      </Card>
      <Card title={t('companyAgent.rules')} desc={t('companyAgent.rulesDesc')} testId="company-agent-rules">
        <div className="space-y-4">
          <Field label={t('companyAgent.quota')} hint={t('companyAgent.quotaDesc')}>
            <input type="number" min={1} max={1000} step={1} className={`${inputCls} max-w-32`} value={quota} onChange={(e) => setQuota(e.target.value)} data-testid="company-agent-quota" />
          </Field>
          <Field label={t('companyAgent.blocked')} hint={t('companyAgent.blockedDesc')}>
            <textarea className={`${inputCls} h-auto min-h-24 py-2`} rows={4} value={words} onChange={(e) => setWords(e.target.value)} data-testid="company-agent-blocked" />
          </Field>
          <Field label={t('companyAgent.policy')} hint={t('companyAgent.policyDesc')}>
            <textarea className={`${inputCls} h-auto min-h-32 py-2`} rows={6} maxLength={8000} value={policy} onChange={(e) => setPolicy(e.target.value)} data-testid="company-agent-policy" />
          </Field>
        </div>
      </Card>
      <Card title={t('companyAgent.model')} testId="company-agent-model">
        <div className="space-y-4">
          {/* the one sentence that says where the question goes when the model is on */}
          <p className="text-sm text-muted" data-testid="company-agent-model-note">{t('companyAgent.modelDesc')}</p>
          <Field label={t('companyAgent.mode')} hint={t('companyAgent.modeDesc')}>
            <select className={`${inputCls} max-w-60`} value={mode} onChange={(e) => setMode(e.target.value as Mode)} data-testid="company-agent-mode">
              {MODES.map((m) => <option key={m.id} value={m.id}>{t(m.label)}</option>)}
            </select>
          </Field>
          <Field label={t('companyAgent.threshold')} hint={t('companyAgent.thresholdDesc')}>
            <input type="number" min={0} max={100} step={5} className={`${inputCls} max-w-32`} value={threshold} onChange={(e) => setThreshold(e.target.value)} data-testid="company-agent-threshold" />
          </Field>
          <div className="flex justify-end">
            <Button variant="primary" busy={busy === 'save'} disabled={!!busy || !valid} onClick={() => void save()} data-testid="company-agent-save">{t('common.save')}</Button>
          </div>
          <div className="border-t border-line pt-4">
            <p className="mb-1.5 flex flex-wrap items-center gap-2 text-label font-medium text-ink">
              {t('companyAgent.key')}
              {info.jevKeySet ? <Badge tone="ok"><span data-testid="company-agent-key-saved">{t('companyAgent.keySaved')}</span></Badge> : <span className="text-xs font-normal text-muted" data-testid="company-agent-key-none">{t('companyAgent.keyNone')}</span>}
            </p>
            <p className="mb-2 text-xs text-faint">{t('companyAgent.keyDesc')}</p>
            <div className="flex flex-wrap items-center gap-2">
              <input type="password" autoComplete="off" spellCheck={false} aria-label={t('companyAgent.key')} className={`${inputCls} max-w-80 flex-1`} value={key} onChange={(e) => setKey(e.target.value)} data-testid="company-agent-key" />
              <Button busy={busy === 'key'} disabled={!!busy || key.trim().length < 8} onClick={() => void saveKey()} data-testid="company-agent-key-save">{t('companyAgent.keySave')}</Button>
              {info.jevKeySet && <Button variant="danger" disabled={!!busy} onClick={() => void removeKey()} data-testid="company-agent-key-remove">{t('companyAgent.keyRemove')}</Button>}
            </div>
          </div>
        </div>
      </Card>
    </div>
  )
}

function Asks({ items, onDecided }: { items: CompanyAgentAskT[]; onDecided: () => void }) {
  const t = useT()
  const act = useAction()
  const [busy, setBusy] = useState<string | null>(null)
  const waiting = items.filter((x) => x.state === 'escalated'), decided = items.filter((x) => x.state !== 'escalated')
  const decide = async (id: string, allow: boolean) => {
    if (busy) return
    setBusy(id)
    try {
      await act(() => api.call(COMPANY_AGENT.decideCompanyAgentAsk, { params: { id }, body: { allow } }), t(allow ? 'companyAgent.allowed' : 'companyAgent.refused'))
      // decided, or no longer waiting (404): the list is read again either way
      onDecided()
    } finally { setBusy(null) }
  }
  return (
    <>
      <Card title={t('companyAgent.waiting')} desc={t('companyAgent.waitingDesc')} testId="company-agent-waiting">
        {waiting.length === 0 ? <p className="text-sm text-muted" data-testid="company-agent-waiting-none">{t('companyAgent.waitingNone')}</p> : (
          <ul className="divide-y divide-line">
            {waiting.map((x) => (
              <AskRow key={x.id} ask={x} actions={<>
                <Button size="sm" variant="primary" busy={busy === x.id} disabled={!!busy} onClick={() => void decide(x.id, true)} data-testid={`company-agent-allow-${x.id}`}>{t('companyAgent.allow')}</Button>
                <Button size="sm" disabled={!!busy} onClick={() => void decide(x.id, false)} data-testid={`company-agent-refuse-${x.id}`}>{t('companyAgent.refuse')}</Button>
              </>} />
            ))}
          </ul>
        )}
      </Card>
      <Card title={t('companyAgent.decided')} testId="company-agent-decided">
        {decided.length === 0 ? <p className="text-sm text-muted">{t('companyAgent.decidedNone')}</p> : (
          <ul className="divide-y divide-line">
            {decided.map((x) => (
              <AskRow key={x.id} ask={x} actions={<Badge tone={x.state === 'refused' ? 'danger' : 'ok'}>{t(x.state === 'refused' ? 'companyAgent.stateRefused' : 'companyAgent.stateAllowed')}</Badge>} />
            ))}
          </ul>
        )}
      </Card>
    </>
  )
}

/** One question: who asked and when, the question (not kept for a refused one), why and how sure, and its buttons or
 * its outcome. */
function AskRow({ ask, actions }: { ask: CompanyAgentAskT; actions: React.ReactNode }) {
  const t = useT(), locale = useLocale()
  const meta = [
    ask.reason ? t('companyAgent.reason', { reason: ask.reason }) : null,
    ask.confidence !== null ? t('companyAgent.confidence', { n: Math.round(ask.confidence * 100) }) : null,
    ask.state !== 'escalated' && ask.decidedBy ? t('companyAgent.by', { who: ask.decidedBy }) : null,
  ].filter(Boolean).join(' · ')
  return (
    <li className="flex flex-wrap items-start gap-3 py-3 first:pt-0 last:pb-0" data-testid={`company-agent-ask-${ask.id}`}>
      <div className="min-w-0 flex-1">
        <p className="text-sm"><span className="font-medium text-ink">{ask.userName}</span> <span className="text-xs text-faint">{formatDateTime(ask.createdAt, locale)}</span></p>
        <p className={ask.question ? 'mt-1 text-sm break-words whitespace-pre-wrap text-ink' : 'mt-1 text-sm text-muted italic'}>{ask.question ?? t('companyAgent.noQuestion')}</p>
        {meta && <p className="mt-1 text-xs text-muted">{meta}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-2">{actions}</div>
    </li>
  )
}
