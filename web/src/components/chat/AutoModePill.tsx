// The auto mode pill in the AI chat's box (docs/decisions/20261125-auto-mode.md): "Ask" / "Auto". One tap changes it.
// The first tap that turns it on shows one sheet: what auto mode does, what always asks, and that each auto step has
// undo; after a yes there, later taps change it at once. Shown only while the team lets this person use it
// (Me.team.autoMode: never for a guest, never with the team value off), and not in a confidential chat. The server
// keeps the value (PUT /api/ai-allowances/auto-mode) and decides every card; this pill only shows and changes it.
// In the desktop app (docs/decisions/20261206-terminal-auto-mode.md) the pill opens the app's own sheet instead: 매번 묻기 /
// 자동 for the AI's commands too, chosen on the app's card (the page can never turn the computer's 자동 on); the mode chosen
// there is saved as the person's value. The app itself asks each person once (the one-time question, just before the first
// run card) while they have not chosen (Me.user.autoModeSet); the page never asks for it.
// `tag` (docs/decisions/20261209-simple-member-ui.md): a box without the AI picker shows no Ask/Auto pill, only a small
// "자동" tag while Auto is on, so Auto is never on unseen; the tag is the same switch both ways: a tap turns Auto off, the
// tag then stays as a quiet "묻기" in this browser (TAG_KEPT_KEY) and a tap turns Auto on again (QA 0.47.1-dev: off from the
// tag had no way back in the box); once Auto is on again the key is cleared, so the tag goes with Auto as before. With the picker the pill is in the picker's footer.
// `visibleTo` (a chat only I wrote in that others see): the count is a visible line beside the pill or tag, not only its
// tooltip, which a touch screen never shows (QA 0.47.1-dev).
import clsx from 'clsx'
import { Zap } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { desktop } from '../../lib/desktop'
import { api, API, errorText } from '../../lib/api'
import { useLocale, useT } from '../../i18n'
import { useMe, useSession } from '../../store/session'
import { toast } from '../../store/ui'
import { confirmDialog } from '../ui'

/** this browser already showed the first-use sheet (a per-viewer convenience: without it, the sheet shows again) */
const SEEN_KEY = 'autoMode.introSeen'
const seen = (): boolean => { try { return localStorage.getItem(SEEN_KEY) === '1' } catch { return false } }
const markSeen = () => { try { localStorage.setItem(SEEN_KEY, '1') } catch { /* private window: asked again next time */ } }
/** the tag was turned off here: it stays (as 묻기) so the same tap turns Auto on again */
const TAG_KEPT_KEY = 'autoMode.tagKept'
const tagKept = (): boolean => { try { return localStorage.getItem(TAG_KEPT_KEY) === '1' } catch { return false } }
const keepTag = () => { try { localStorage.setItem(TAG_KEPT_KEY, '1') } catch { /* private window: the tag goes with Auto */ } }
const dropKeptTag = () => { try { localStorage.removeItem(TAG_KEPT_KEY) } catch { /* nothing kept */ } }

/** the person's value being saved after the app's sheet answered: a message sent meanwhile waits for it, so its turn
 * starts with the mode just chosen (final QA 12-07: the first command right after switching to 자동 still asked) */
let saving: Promise<unknown> | null = null
export const autoModeSaved = (): Promise<unknown> => saving ?? Promise.resolve()

/** what the app's sheet is opened with: the pill's box in the page's CSS pixels (none when it has no size) */
export function pillBox(el: Element | null): { at: { x: number; y: number; width: number; height: number } } | undefined {
  const r = el?.getBoundingClientRect()
  if (!r || !(r.width > 0) || ![r.left, r.top, r.width, r.height].every(Number.isFinite)) return undefined
  return { at: { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) } }
}

/** `shared`: a shared or project chat someone else wrote in or a guest is in (not Chat.shared.solo), where the AI's
 * commands never run in Auto (server chat/terminal-auto.ts AUTO_IN_SHARED_CHATS): in the desktop app the pill says 묻기
 * there, with why (Mac QA 12-06) */
/** `visibleTo`: a project or shared chat only I wrote in (Chat.shared.solo), where Auto works as in my own chat: how many
 * people see it, said on the pill so it never reads as a private chat (independent review of #1350) */
export function AutoModePill({ hidden, shared, tag, visibleTo }: { hidden?: boolean; shared?: boolean; tag?: boolean; visibleTo?: number }) {
  const t = useT()
  const locale = useLocale()
  const me = useMe()
  const [busy, setBusy] = useState(false)
  const [kept, setKept] = useState(tagKept)
  /** Auto as the last render showed it: the kept 묻기 tag is cleared only when Auto comes back on, not while it goes off */
  const wasOn = useRef<boolean | null>(null)
  const button = useRef<HTMLButtonElement>(null)
  const sheet = desktop()?.terminalChat?.autoMode
  const chosen = me?.user?.autoModeSet === true
  /** save what the app's sheet chose as the person's value (only when it differs) */
  const save = (mode: 'ask' | 'auto' | null, now: boolean) => {
    const run = async () => {
      if (mode === null || (mode === 'auto') === now) { if (mode !== null && !chosen) await api.call(API.setAutoMode, { body: { on: mode === 'auto', via: 'pill' } }).catch(() => {}); return }
      await api.call(API.setAutoMode, { body: { on: mode === 'auto', via: 'pill' } })
      await useSession.getState().refreshMe()
    }
    const p = run()
    saving = p.catch(() => {})
    void saving.then(() => { if (saving === p) saving = null })
    return p
  }
  // in the desktop app the pill says this computer's own mode (the app's chip), never only the person's value: the two
  // can differ (another computer set the value, or the one-time question was left as it was; final QA 12-07 N1)
  const chat = desktop()?.terminalChat
  const [appAuto, setAppAuto] = useState<boolean | null>(null)
  useEffect(() => {
    if (!chat || !sheet) return
    let live = true
    const take = (c: { auto?: boolean } | null) => { if (live && c && typeof c.auto === 'boolean') setAppAuto(c.auto) }
    void chat.chip().then(take, () => {})
    const off = chat.onChip(take)
    return () => { live = false; off() }
  }, [chat, sheet])
  // (the one-time question is the app's own: it asks just before the first run card and saves the answer itself. The
  // pill asked for it each time it mounted, so it showed on the empty page and in chats with no command; launch day
  // 12-07)
  if (hidden || !me?.team?.autoMode) return null
  const saved = me.user?.autoMode === true
  // the desktop app: its commands never run in Auto in a shared or project chat someone else wrote in or a guest is in
  // (a chat only I wrote in is `shared` false here: Chat.shared.solo), whatever the mode
  const sharedOff = !!sheet && !!shared
  const on = sharedOff ? false : sheet && appAuto !== null ? appAuto : saved
  // Auto on again (from the tag or anywhere else): the tag is back to its usual self, gone with Auto next time
  if (on && kept && wasOn.current === false) { dropKeptTag(); setKept(false) }
  wasOn.current = on
  // the tag: while Auto is on here, and after it was turned off from the tag (to turn it on again)
  if (tag && !on && !kept) return null
  const change = async () => {
    if (busy) return
    if (sharedOff) { toast({ level: 'info', text: t('autoMode.pill.sharedOff') }); return }
    if (sheet) {
      setBusy(true)
      // the pill says the mode chosen at once; the app's chip confirms it (it came seconds later: Mac QA 12-06)
      // the pill's box: the app opens its sheet beside it (QA 12-08: placed like a run card, it floated
      // far below the pill on Home)
      try { const mode = await sheet(pillBox(button.current)); if (mode !== null) setAppAuto(mode === 'auto'); await save(mode, saved) }
      catch (e) { toast({ level: 'error', text: errorText(e, locale, t('error.network')) }) }
      finally { setBusy(false) }
      return
    }
    if (!on && !seen()) {
      const yes = await confirmDialog({
        title: t('autoMode.intro.title'),
        body: (
          <div className="space-y-2 text-sm" data-testid="auto-mode-intro">
            <p>{t('autoMode.intro.what')}</p>
            <p>{t('autoMode.intro.floor')}</p>
            <p>{t('autoMode.intro.undo')}</p>
          </div>
        ),
        confirm: t('autoMode.intro.turnOn'),
      })
      if (!yes) return
      markSeen()
    }
    setBusy(true)
    try {
      await api.call(API.setAutoMode, { body: { on: !on, via: 'pill' } })
      await useSession.getState().refreshMe()
      // the tag stays as 묻기: say that the same tap turns it on again
      if (tag && on) { keepTag(); setKept(true); toast({ level: 'info', text: t('autoMode.tag.offToast') }) }
    } catch (e) {
      toast({ level: 'error', text: errorText(e, locale, t('error.network')) })
    } finally { setBusy(false) }
  }
  const base = sharedOff ? t('autoMode.pill.sharedOff') : on ? t('autoMode.pill.onLabel') : t('autoMode.pill.offLabel')
  const visible = !sharedOff && visibleTo && visibleTo > 1 ? t('autoMode.pill.visible', { n: visibleTo }) : null
  const label = visible ? `${base}. ${visible}` : base
  const control = (
    <button
      ref={button}
      type="button"
      onClick={() => void change()}
      aria-pressed={on}
      aria-label={label}
      title={label}
      disabled={busy}
      className={clsx(tag
        ? clsx('touch-hit inline-flex h-6 shrink-0 items-center gap-0.5 rounded-md px-1.5 text-xs font-medium transition', on ? 'bg-accent/10 text-accent hover:bg-accent/15' : 'text-muted hover:bg-subtle hover:text-ink')
        : clsx('touch-hit inline-flex h-8 shrink-0 items-center gap-1 rounded-full border px-2.5 text-xs font-medium transition',
          on ? 'border-accent bg-accent/10 text-accent' : 'border-line text-muted hover:text-ink'), busy && 'opacity-60')}
      data-testid={tag ? 'auto-mode-tag' : 'auto-mode-pill'}
    >
      <Zap size={tag ? 12 : 13} aria-hidden />
      <span>{on ? t('autoMode.pill.auto') : t('autoMode.pill.ask')}</span>
    </button>
  )
  if (!visible) return control
  // (aria-hidden: the button's own label already says it)
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      {control}
      <span className="min-w-0 text-xs leading-4 break-keep text-muted" aria-hidden data-testid="auto-mode-visible">{visible}</span>
    </span>
  )
}
