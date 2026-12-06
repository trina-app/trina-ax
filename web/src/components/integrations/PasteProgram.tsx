// Settings › Connectors › Add custom connector › "On the team server" (docs/decisions/20261206-paste-connect.md, the
// plan's D9): one box to paste a program's command or config (`npx -y @playwright/mcp`, a `claude mcp add …` line, an
// `mcpServers` JSON block), read in this browser by the same parser as a chat's paste (shared/src/connect/paste.ts,
// program.ts), then the same card (chat/ProgramConnectCard.tsx ProgramCard): the exact command with each secret as ••••,
// each secret as its own field (filled in from the paste, which is the person's own), who uses it ("Everyone" only for an
// owner or admin from a stepped-up sign-in) and Connect. Each value is sealed here for 'integration.secret' on its own;
// the server checks everything again (service.ts createProgram). Nothing is run from this page and nothing is a shell.
import { useEffect, useState } from 'react'
import type { ConnectProgram, Integration, ProgramIntegrationInput } from '@mycel/shared/api'
import { parsePasted, PASTE_MAX_BYTES } from '@mycel/shared/connect/paste'
import { programComputerOnly, programFields, programLine, programSpec, programValues, type PastedProgram } from '@mycel/shared/connect/program'
import { api, API } from '../../lib/api'
import { sealSecret } from '../../lib/seal'
import { useT } from '../../i18n'
import { isAdmin, useMe } from '../../store/session'
import { Button, Field, inputCls } from '../ui'
import { ProgramCard, programFieldKey, type ProgramChoice } from '../chat/ProgramConnectCard'

/** What the paste holds that can run on the team server: its programs (no working folder of their own, a command that
 * fits a stored one), the card's view of them and the values the paste itself held. null: nothing. */
function readPaste(text: string): { items: PastedProgram[]; program: Omit<ConnectProgram, 'everyone'>; values: Record<string, string> } | null {
  let items: PastedProgram[]
  try {
    items = parsePasted(text).items.filter((i): i is PastedProgram => i.type === 'stdio' && !i.cwd && !!programSpec(i, 'server'))
  } catch { return null }
  if (!items.length) return null
  const values: Record<string, string> = {}
  items.forEach((it, n) => { for (const [k, v] of Object.entries(programValues(it))) values[programFieldKey(n, k)] = v })
  return {
    items,
    program: {
      items: items.map((i) => ({ name: i.name, line: programLine(i), fields: programFields(i).map((name) => ({ name, filled: false })), caution: false, ...(programComputerOnly(i) ? { computerOnly: true as const } : {}) })),
      places: ['server'],
    },
    values,
  }
}

/** Whether this team server runs programs as connectors now (GET /api/integrations/programs/ready), asked once `ask`
 * is true; false until it answers, and on an older server. */
export function useProgramsReady(ask: boolean): boolean {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    if (!ask) return
    let live = true
    api.call(API.programsReady).then((r) => { if (live) setReady(r.ready) }, () => { if (live) setReady(false) })
    return () => { live = false }
  }, [ask])
  return ask && ready
}

export function PasteProgram({ onAdded }: { onAdded: (i: Integration) => void }) {
  const t = useT()
  const me = useMe()
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [read, setRead] = useState<ReturnType<typeof readPaste>>(null)
  // "Everyone": an owner or admin (one whose sign-in has not confirmed it's them yet sees the way to confirm on the card;
  // the server reads the role and the confirmation again on Connect)
  const everyone = isAdmin(me)

  const next = () => {
    const r = text.trim() ? readPaste(text) : null
    if (!r || r.program.items.every((x) => x.computerOnly)) return setError(t(r ? 'programs.paste.docker' : 'programs.paste.nothing'))
    setError(null)
    setRead(r)
  }

  if (read) {
    const connect = async (o: ProgramChoice): Promise<boolean> => {
      const team = o.who === 'everyone'
      const typed = o.values.filter((v) => v.value.trim())
      const key = typed.length ? await api.call(API.sealingKey) : null
      let last: Integration | null = null
      for (const n of o.items) {
        const item = read.items[n]!
        const values = key ? await Promise.all(typed.filter((v) => v.item === n).map(async (v) => ({ name: v.name, sealed: await sealSecret(key, v.value.trim(), 'integration.secret') }))) : []
        last = await api.call(API.createProgramIntegration, { body: { name: item.name.slice(0, 60), spec: programSpec(item, 'server') as ProgramIntegrationInput['spec'], scope: team ? 'team' : 'personal', values } })
      }
      // the dialog closes and the list says how its check went (useIntegrationActions saved), so the card says nothing
      const made = last
      if (made) queueMicrotask(() => onAdded(made))
      return false
    }
    return (
      <div data-testid="program-paste-card">
        <ProgramCard program={{ ...read.program, everyone }} team={false} initialValues={read.values} skipLabel={t('integrations.pick.back')}
          onConnect={connect} onSkip={async () => setRead(null)} />
      </div>
    )
  }
  return (
    <div className="space-y-3">
      <Field label={t('programs.paste.label')} hint={t('programs.paste.hint')} error={error ?? undefined}>
        <textarea className={`${inputCls} min-h-28 font-mono text-xs`} value={text} spellCheck={false} autoComplete="off" autoCapitalize="off" maxLength={PASTE_MAX_BYTES}
          placeholder={'npx -y @playwright/mcp@latest\n{ "mcpServers": { … } }'} onChange={(e) => { setText(e.target.value); setError(null) }} data-autofocus data-testid="program-paste" />
      </Field>
      <div className="flex justify-end">
        <Button variant="primary" disabled={!text.trim()} onClick={next} data-testid="program-paste-next">{t('common.continue')}</Button>
      </div>
    </div>
  )
}
