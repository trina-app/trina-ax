// A paste card (connect_service with `pasted`, docs/decisions/20261206-paste-connect.md D3): the person pasted a command
// or a config and the AI shows it here to add. One card: the exact command (each secret as ••••), where it runs, who uses
// it ("Everyone" only for an owner or admin; the server reads the role again on Connect), each secret as its own sealed
// field, and one caution line when the AI's command is not exactly one the person pasted. Nothing runs before Connect.
// A value found in the person's own message is the server's already (the field says so and may be left empty); one
// typed here is sealed in this browser (lib/connectCard.ts connectProgram). A program on this computer takes its
// values in the desktop app's own window, never here. Several programs in one paste: one row each, with a tick box.
// An install line (npm i -g, pip install: `install`) is a row of its own: it installs into the person's own dev
// environment on the team server, for them alone, so it is off while "Everyone" is chosen. `notes`: the server's lines
// about parts of the paste not on the card (an install line that does not run here, and its real cause).
import clsx from 'clsx'
import { Info, Lock, Monitor, Plug, Server, Terminal, TriangleAlert } from 'lucide-react'
import { useId, useState } from 'react'
import type { ConnectProgram, ProgramPlace } from '@mycel/shared/api'
import { errorText } from '../../lib/api'
import { connectProgram, skipConnect, type ConnectAccess, type ConnectServiceRequest } from '../../lib/connectCard'
import { canSeal } from '../../lib/seal'
import { stepUpPending } from '../../lib/stepUp'
import { useMe } from '../../store/session'
import { openStepUp } from '../stepup/StepUpDialog'
import { useLocale, useT } from '../../i18n'
import { toast } from '../../store/ui'
import { Badge, Button, inputCls } from '../ui'

type Busy = 'connect' | 'skip' | null

/** What Connect sends: the ticked programs by index, where they run, who uses them, and each value typed (or filled in
 * from the paste) on the card. */
export interface ProgramChoice { items: number[]; place: ProgramPlace; who: ConnectAccess; values: { item: number; name: string; value: string }[] }

/** a field's key in `values` (and in ProgramCard's `initialValues`) */
export const programFieldKey = (item: number, name: string) => `${item}\u0000${name}`

/** The chat's paste card: Connect and Not now answer the AI's card (POST /api/turns/:id/connect). */
export default function ProgramConnectCard({ request: r }: { request: ConnectServiceRequest }) {
  return (
    <ProgramCard program={r.program!} team={r.scope === 'team'} why={r.why}
      onConnect={async (o) => {
        const res = await connectProgram(r, o)
        // nothing was added (a pasted program that is no connector): the card closes, so its reason shows as a notice
        if (res?.state === 'skipped' && res.lastError) toast({ level: 'warn', text: res.lastError })
        return res?.state === 'connected'
      }}
      onSkip={() => skipConnect(r).then(() => {})} />
  )
}

/** The one paste card, wherever the programs come from: the AI's card in a chat (above), or Settings › Connectors'
 * "Paste a command or config" (components/integrations/PasteProgram.tsx), which fills in the values the paste held
 * (`initialValues`, by programFieldKey) and says Back instead of Not now (`skipLabel`). `onConnect` resolves true when
 * the card should say they were added (Settings' resolves false: its list says how each one's check went). */
export function ProgramCard({ program: p, team, why, initialValues, skipLabel, onConnect, onSkip }: {
  program: ConnectProgram
  team: boolean
  why?: string
  initialValues?: Record<string, string>
  skipLabel?: string
  onConnect: (o: ProgramChoice) => Promise<boolean>
  onSkip: () => Promise<void>
}) {
  const t = useT()
  const locale = useLocale()
  const id = useId()
  const many = p.items.length > 1
  const [ticked, setTicked] = useState<boolean[]>(() => p.items.map(() => true))
  const [who, setWho] = useState<ConnectAccess>(team ? 'everyone' : 'me')
  const [chosen, setChosen] = useState<ProgramPlace>(p.places[0]!)
  const [values, setValues] = useState<Record<string, string>>(() => ({ ...initialValues }))
  const [busy, setBusy] = useState<Busy>(null)
  const [error, setError] = useState<string | null>(null)
  const secure = canSeal()
  // an owner or admin whose sign-in has not confirmed it's them: "Everyone" is offered with the way to confirm (Connect
  // for everyone is refused until then, and that refusal opens the same step)
  const confirmFirst = stepUpPending(useMe())
  // a program for everyone runs on the team server (a computer serves only its owner)
  const places: ProgramPlace[] = who === 'everyone' ? p.places.filter((x) => x === 'server') : p.places
  const place: ProgramPlace = places.includes(chosen) ? chosen : places[0] ?? 'server'
  const offRow = (i: number) => (p.items[i]!.install ? who === 'everyone' : place === 'server' && !!p.items[i]!.computerOnly)
  const picked = p.items.map((_, i) => i).filter((i) => ticked[i] && !offRow(i))
  const programsHere = p.items.some((x) => !x.install)
  const fieldKey = programFieldKey
  const fields = place === 'server' ? picked.flatMap((i) => p.items[i]!.fields.map((f) => ({ item: i, ...f }))) : []
  const needsKeysHere = place === 'computer' && picked.some((i) => p.items[i]!.fields.length)
  const missing = fields.some((f) => !f.filled && !values[fieldKey(f.item, f.name)]?.trim())
  const typed = fields.some((f) => values[fieldKey(f.item, f.name)]?.trim())
  const caution = p.items.some((x, i) => x.caution && ticked[i])
  const working = busy !== null
  const title = many ? t('connect.programsTitle', { n: p.items.length }) : t(p.items[0]!.install ? 'connect.installTitle' : 'connect.programTitle', { name: p.items[0]!.name })

  const connect = async () => {
    if (working || !picked.length || missing || (typed && !secure)) return
    setBusy('connect')
    setError(null)
    try {
      const ok = await onConnect({ items: picked, place, who, values: fields.map((f) => ({ item: f.item, name: f.name, value: values[fieldKey(f.item, f.name)] ?? '' })) })
      if (ok) toast({ level: 'success', text: t('connect.programAdded', { name: many ? p.items.filter((_, i) => picked.includes(i)).map((x) => x.name).join(', ') : p.items[0]!.name }) })
      setValues({})
    } catch (e) {
      setError(errorText(e, locale, t('error.network')))
    } finally {
      setBusy(null)
    }
  }
  const skip = async () => {
    setBusy('skip')
    setError(null)
    try { await onSkip() } catch (e) { setError(errorText(e, locale, t('error.network'))) } finally { setBusy(null) }
  }

  return (
    <form
      className="my-3 overflow-hidden rounded-2xl border border-line"
      aria-labelledby={`${id}-title`}
      data-testid="connect-card"
      data-case="program"
      onSubmit={(e) => {
        e.preventDefault()
        void connect()
      }}
    >
      <div className="flex items-start gap-2 bg-subtle px-4 py-2.5 text-sm font-semibold">
        <Plug size={16} className="mt-0.5 shrink-0 text-accent-text" aria-hidden />
        <span id={`${id}-title`} className="min-w-0 flex-1 [overflow-wrap:anywhere]" data-testid="connect-title">{title}</span>
        {team && <Badge tone="accent">{t('connect.team')}</Badge>}
      </div>
      <div className="space-y-3 px-4 pt-3 pb-3 text-sm">
        {caution && (
          <p role="note" className="flex items-start gap-2 rounded-lg bg-warn-soft px-3 py-2 text-xs text-warn" data-testid="connect-program-caution">
            <TriangleAlert size={14} className="mt-0.5 shrink-0" aria-hidden />
            <span className="min-w-0 [overflow-wrap:anywhere]">{t('connect.programCaution')}</span>
          </p>
        )}
        {why && <p className="whitespace-pre-wrap text-muted [overflow-wrap:anywhere]">{why}</p>}
        {p.notes?.map((n, i) => (
          <p key={i} role="note" className="flex items-start gap-1.5 text-xs text-muted" data-testid="connect-program-note">
            <Info size={12} className="mt-0.5 shrink-0" aria-hidden />
            <span className="min-w-0 [overflow-wrap:anywhere]">{n}</span>
          </p>
        ))}
        <div className="space-y-2" data-testid="connect-program-items">
          {p.items.map((it, i) => {
            const off = offRow(i)
            const command = (
              <>
                <pre className="scroll-thin max-h-28 overflow-auto rounded-lg border border-line bg-subtle px-3 py-2 font-mono text-xs whitespace-pre-wrap text-ink [overflow-wrap:anywhere]" data-testid="connect-program-command">
                  {it.line}
                </pre>
                {it.install && (
                  <span className="mt-1 flex items-start gap-1.5 text-xs text-muted" data-testid="connect-program-install-note">
                    <Terminal size={12} className="mt-0.5 shrink-0" aria-hidden />
                    <span className="min-w-0 [overflow-wrap:anywhere]">{t('connect.installNote')}</span>
                  </span>
                )}
              </>
            )
            if (!many) return <div key={i}>{command}</div>
            return (
              <label key={i} className={clsx('block', off && 'opacity-60')} data-testid="connect-program-row">
                <span className="mb-1 flex items-center gap-2 font-medium text-ink">
                  <input type="checkbox" checked={!!ticked[i] && !off} disabled={working || off} onChange={(e) => setTicked((x) => x.map((v, n) => (n === i ? e.target.checked : v)))} className="accent-[var(--c-accent)]" data-testid={`connect-program-tick-${i}`} />
                  <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{it.name}</span>
                  {it.caution && <TriangleAlert size={12} className="shrink-0 text-warn" aria-label={t('connect.programCautionShort')} />}
                </span>
                {command}
              </label>
            )
          })}
        </div>

        {fields.length > 0 && (
          <div className="space-y-2" data-testid="connect-program-fields">
            {fields.map((f) => (
              <label key={fieldKey(f.item, f.name)} className="block">
                <span className="mb-1 block font-mono text-label font-medium text-ink [overflow-wrap:anywhere]">{many ? `${p.items[f.item]!.name} · ${f.name}` : f.name}</span>
                <input
                  className={inputCls}
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  autoCapitalize="off"
                  disabled={!secure || working}
                  placeholder={f.filled ? t('connect.programFilled') : undefined}
                  value={values[fieldKey(f.item, f.name)] ?? ''}
                  onChange={(e) => setValues((v) => ({ ...v, [fieldKey(f.item, f.name)]: e.target.value }))}
                  data-testid={`connect-program-field-${f.name}`}
                />
              </label>
            ))}
            <p className="flex items-start gap-1.5 text-xs text-muted" data-testid="connect-where">
              <Lock size={12} className="mt-0.5 shrink-0" aria-hidden />
              <span className="min-w-0 [overflow-wrap:anywhere]">{t('connect.programFieldsWhere')}</span>
            </p>
            {!secure && <p className="text-xs text-warn" data-testid="connect-https-only">{t('credentials.httpsOnly')}</p>}
          </div>
        )}

        {places.length > 1 && programsHere && (
          <fieldset>
            <legend className="mb-1.5 text-label font-medium text-ink">{t('connect.programWhere')}</legend>
            <div className="flex flex-wrap gap-2">
              {places.map((x) => (
                <label key={x} className={clsx('flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2', place === x ? 'border-accent bg-accent-soft' : 'border-line hover:bg-hover')}>
                  <input type="radio" name={`${id}-place`} value={x} checked={place === x} disabled={working} onChange={() => setChosen(x)} className="accent-[var(--c-accent)]" data-testid={`connect-program-place-${x}`} />
                  {t(x === 'computer' ? 'connect.programComputer' : 'connect.programServer')}
                </label>
              ))}
            </div>
          </fieldset>
        )}
        {programsHere && (
          <p className="flex items-start gap-1.5 text-xs text-muted" data-testid="connect-program-reach">
            {place === 'computer' ? <Monitor size={12} className="mt-0.5 shrink-0" aria-hidden /> : <Server size={12} className="mt-0.5 shrink-0" aria-hidden />}
            <span className="min-w-0 [overflow-wrap:anywhere]">{t(place === 'computer' ? (needsKeysHere ? 'connect.programReachComputerKeys' : 'connect.programReachComputer') : 'connect.programReachServer')}</span>
          </p>
        )}

        {p.everyone && !team && (
          <fieldset>
            <legend className="mb-1.5 text-label font-medium text-ink">{t('connect.access')}</legend>
            <div className="flex flex-wrap gap-2">
              {(['me', 'everyone'] as const).map((a) => (
                <label key={a} className={clsx('flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2', who === a ? 'border-accent bg-accent-soft' : 'border-line hover:bg-hover')}>
                  <input type="radio" name={`${id}-who`} value={a} checked={who === a} disabled={working} onChange={() => setWho(a)} className="accent-[var(--c-accent)]" data-testid={`connect-access-${a}`} />
                  {t(a === 'me' ? 'connect.access.me' : 'connect.access.everyone')}
                </label>
              ))}
            </div>
          </fieldset>
        )}
        {/* for everyone (chosen, or a team card), from a sign-in not confirmed yet: confirm first, here */}
        {who === 'everyone' && confirmFirst && (
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5" data-testid="connect-access-step-up">
            <p className="text-xs text-muted">{t('programs.everyoneStepUp')}</p>
            <Button size="sm" type="button" disabled={working} onClick={() => openStepUp('action')} data-testid="connect-access-step-up-open">{t('stepUp.confirm')}</Button>
          </div>
        )}

        {busy === 'connect' && (
          <p role="status" className="text-xs text-muted" data-testid="connect-progress">
            {t(place === 'computer' ? 'connect.programConfirmOnComputer' : 'connect.checking')}
          </p>
        )}
        {error && (
          <p role="alert" className="text-xs text-danger [overflow-wrap:anywhere]" data-testid="connect-error">
            {error}
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line px-4 py-2.5">
        <Button size="sm" variant="ghost" disabled={working} busy={busy === 'skip'} onClick={() => void skip()} data-testid="connect-skip">
          {skipLabel ?? t('connect.notNow')}
        </Button>
        <Button size="sm" variant="primary" type="submit" disabled={working || !picked.length || missing || (typed && !secure)} busy={busy === 'connect'} data-testid="connect-submit">
          {t('connect.connect')}
        </Button>
      </div>
    </form>
  )
}
