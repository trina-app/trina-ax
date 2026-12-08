// Local Claude Code's permission mode, a small control in the composer next to the engine (only while the chat's engine
// is Local Claude Code; docs/decisions/20261208-dev-mode-local-claude.md): Ask (every Bash, Edit and Write asks on a
// card in the chat), Auto-edit (edits inside the chat's folder run, commands ask), Full access (nothing asks). Full
// access needs a second confirm, and the server takes it only with `confirmFull`. The server keeps the mode per chat
// (GET/PUT /api/chats/:id/dev-agent) and decides every ask; this control only shows and changes it.
import clsx from 'clsx'
import { ChevronUp, FilePen, ShieldAlert, ShieldCheck } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { DevAgentChatSettings, DevAgentMode } from '@mycel/shared/api'
import { api, API, errorText } from '../../lib/api'
import { useLocale, useT, type MessageKey } from '../../i18n'
import { toast } from '../../store/ui'
import { confirmDialog } from '../ui'
import { MenuButton, type MenuItem } from '../rooms/MenuButton'

export const DEV_MODES: readonly DevAgentMode[] = ['ask', 'auto-edit', 'full']
export const DEV_MODE_KEY: Record<DevAgentMode, { label: MessageKey; hint: MessageKey }> = {
  ask: { label: 'devAgent.mode.ask', hint: 'devAgent.mode.askHint' },
  'auto-edit': { label: 'devAgent.mode.autoEdit', hint: 'devAgent.mode.autoEditHint' },
  full: { label: 'devAgent.mode.full', hint: 'devAgent.mode.fullHint' },
}
const ICON = { ask: ShieldCheck, 'auto-edit': FilePen, full: ShieldAlert } as const

/**
 * Change the chat's mode. Full access only after `confirmFull` says yes (the second confirm), and then with
 * `confirmFull: true`; the other modes at once. null: the person said no to Full access (nothing sent).
 */
export async function changeDevMode(chatId: string, mode: DevAgentMode, confirmFull: () => Promise<boolean>): Promise<DevAgentChatSettings | null> {
  if (mode === 'full' && !(await confirmFull())) return null
  return api.call(API.setDevAgentMode, { params: { id: chatId }, body: mode === 'full' ? { mode, confirmFull: true as const } : { mode } })
}

/** The chat's mode, read once per chat (unreadable: Ask, the server's own default; the server decides every ask anyway),
 * and a change that asks the second confirm for Full access. Kept by the composer, so the picker's footer and the mark
 * on its button agree, and a confirm outlives the picker closing. */
export function useDevMode(chatId: string | null) {
  const t = useT()
  const locale = useLocale()
  const [mode, setMode] = useState<DevAgentMode | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let live = true
    setMode(null)
    if (!chatId) return
    api.call(API.getDevAgentChat, { params: { id: chatId } }).then((s) => { if (live) setMode(s.mode) }, () => { if (live) setMode('ask') })
    return () => { live = false }
  }, [chatId])
  const now = mode ?? 'ask'
  const pick = async (m: DevAgentMode) => {
    if (!chatId || busy || m === now) return
    setBusy(true)
    try {
      const saved = await changeDevMode(chatId, m, () => confirmDialog({
        title: t('devAgent.full.title'),
        body: (
          <div className="space-y-2 text-sm" data-testid="dev-mode-full-confirm">
            <p>{t('devAgent.full.body')}</p>
            <p>{t('devAgent.full.undo')}</p>
          </div>
        ),
        confirm: t('devAgent.full.confirm'),
        danger: true,
      }))
      if (saved) setMode(saved.mode)
    } catch (e) {
      toast({ level: 'error', text: errorText(e, locale, t('error.network')) })
    } finally { setBusy(false) }
  }
  return { mode: now, loaded: mode !== null, busy, pick }
}
export type DevMode = ReturnType<typeof useDevMode>

/** The picker footer's mode menu, like T3 Code's "Full access ⌃": the mode's mark and name; Ask, Auto-edit and Full
 * access with a line each (docs/decisions/20261208-engine-picker-t3-style.md). */
export function DevModeMenu({ dev }: { dev: DevMode }) {
  const t = useT()
  const Icon = ICON[dev.mode]
  const label = t(DEV_MODE_KEY[dev.mode].label)
  const items: MenuItem[] = DEV_MODES.map((m) => {
    const I = ICON[m]
    return { label: t(DEV_MODE_KEY[m].label), hint: t(DEV_MODE_KEY[m].hint), checked: m === dev.mode, icon: <I size={14} aria-hidden className="shrink-0" />, onSelect: () => void dev.pick(m), testId: `dev-mode-${m}` }
  })
  return (
    <MenuButton
      label={t('devAgent.mode.name', { mode: label })}
      tip={t('devAgent.mode.title')}
      heading={t('devAgent.mode.title')}
      items={items}
      icon={<><Icon size={13} aria-hidden className="shrink-0" /><span>{label}</span><ChevronUp size={12} aria-hidden className="shrink-0" /></>}
      compact
      bare
      buttonClassName={clsx('touch-hit inline-flex h-7 shrink-0 items-center gap-1 rounded-full border px-2.5 text-xs font-medium whitespace-nowrap transition',
        dev.mode === 'full' ? 'border-danger/50 text-danger' : dev.mode === 'auto-edit' ? 'border-accent bg-accent/10 text-accent' : 'border-line text-muted hover:text-ink',
        (dev.busy || !dev.loaded) && 'opacity-60')}
      testId="dev-mode-picker"
    />
  )
}

/** The mark on the picker's button while the mode lets something run without a card (Auto-edit, Full access): read
 * only, the menu is in the picker's footer. Ask has none. */
export function DevModeMark({ mode }: { mode: DevAgentMode }) {
  const t = useT()
  if (mode === 'ask') return null
  const Icon = ICON[mode]
  return (
    <span className={clsx('inline-flex shrink-0 items-center', mode === 'full' ? 'text-danger' : 'text-accent')} data-testid="dev-mode-mark" data-mode={mode}>
      <Icon size={12} aria-hidden />
      <span className="sr-only">{t(DEV_MODE_KEY[mode].label)}</span>
    </span>
  )
}

/** The mode as its own control in the box's row (a composer without the picker: the person may not pick the engine). */
export function DevModePicker({ chatId }: { chatId: string }) {
  const dev = useDevMode(chatId)
  return <DevModeMenu dev={dev} />
}
