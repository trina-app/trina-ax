// Settings › 화면 (docs/decisions/20261211-settings-groups-appearance.md): how the app looks for this person, on every
// device they sign in on. The theme as three picture cards (ThemeCards.tsx), then one group card (SettingsGroup.tsx)
// with 글자 크기 (the slider, lib/textSize.ts) and, on a computer, 채팅 너비 (기본 46rem / 넓게 64rem, lib/chatWidth.ts;
// a phone's chat is narrower than either, so the row is not there). Each saves at once.
import clsx from 'clsx'
import { useEffect, useId, useRef, useState } from 'react'
import type { ChatWidth, TextSize } from '@mycel/shared/api'
import { useLocale, useT } from '../../i18n'
import { errorText } from '../../lib/api'
import { CHAT_WIDTHS } from '../../lib/chatWidth'
import { pickTextSize, TEXT_SIZE_PERCENT, TEXT_SIZES, useTextSize } from '../../lib/textSize'
import { useMeStrict, useSession } from '../../store/session'
import { toast } from '../../store/ui'
import { useMediaQuery } from '../ui'
import { SettingRow } from './SettingRow'
import { SettingsGroup } from './SettingsGroup'
import { ThemeCards } from './ThemeCards'

export function Appearance() {
  const t = useT()
  const locale = useLocale()
  const me = useMeStrict()
  const setTheme = useSession((s) => s.setTheme)
  const phone = useMediaQuery('(max-width: 767.98px)')
  const themeId = useId()
  return (
    <section data-testid="appearance">
      {/* the page's name is in the bar above on a phone (SettingsDialog.tsx) */}
      <h2 className="mb-6 text-title font-semibold max-md:sr-only">{t('settings.appearance')}</h2>
      <h3 id={themeId} className="mb-3 text-title-sm font-semibold">{t('settings.theme')}</h3>
      <ThemeCards value={me.user.prefs.theme ?? 'system'} labelledBy={themeId}
        onChange={(x) => void setTheme(x).catch((e) => toast({ level: 'error', text: errorText(e, locale, t('error.network')) }))} />
      <SettingsGroup className="mt-8" testId="appearance-rows">
        <TextSizeRow />
        {!phone && <ChatWidthRow />}
      </SettingsGroup>
    </section>
  )
}

/** 글자 크기, like a phone's Text Size: a slider from a small to a large letter, five steps (lib/textSize.ts). The line
 * under it reads at the chosen size. The whole app takes the size when the slider is let go, or at once with the keyboard
 * or a tap (its change event): taking it during a drag would move the slider under the pointer. 기본 is the way back (no
 * reset button). Saved to the account a moment after the last change, so a few quick steps are one save. */
function TextSizeRow() {
  const t = useT()
  const locale = useLocale()
  const setTextSize = useSession((s) => s.setTextSize)
  // what the app uses (also when the account's size arrives while this is open), and what the slider points at
  const applied = useTextSize()
  const [size, setSize] = useState<TextSize>(applied)
  useEffect(() => setSize(applied), [applied])
  const input = useRef<HTMLInputElement>(null)
  const pending = useRef<{ size: TextSize; timer: ReturnType<typeof setTimeout> } | null>(null)
  const save = (s: TextSize) => void setTextSize(s).catch((e) => toast({ level: 'error', text: errorText(e, locale, t('error.network')) }))
  const commit = (s: TextSize) => {
    setSize(s)
    pickTextSize(s)
    if (pending.current) clearTimeout(pending.current.timer)
    pending.current = { size: s, timer: setTimeout(() => { pending.current = null; save(s) }, 400) }
  }
  const latest = useRef(commit)
  latest.current = commit
  useEffect(() => {
    const el = input.current
    const onChange = () => latest.current(TEXT_SIZES[Number(el?.value)] ?? 'default')
    el?.addEventListener('change', onChange)
    return () => {
      el?.removeEventListener('change', onChange)
      // closing Settings right after a change still saves it
      const p = pending.current
      if (p) { clearTimeout(p.timer); save(p.size) }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const ids = useId()
  const glyph = t('settings.textSize.glyph')
  // during a drag the line under the slider shows the size it points at
  const ratio = TEXT_SIZE_PERCENT[size] / TEXT_SIZE_PERCENT[applied]
  return (
    <SettingRow
      belowFull
      id={`${ids}-text-size`}
      title={t('settings.textSize')}
      testId="text-size-row"
      control={
        <div className="flex w-full items-center gap-3 @lg:w-72">
          <span aria-hidden className="w-5 shrink-0 text-center text-xs text-muted">{glyph}</span>
          <input
            ref={input}
            id={`${ids}-text-size`}
            type="range"
            min={0}
            max={TEXT_SIZES.length - 1}
            step={1}
            value={TEXT_SIZES.indexOf(size)}
            onChange={(e) => setSize(TEXT_SIZES[Number(e.target.value)] ?? 'default')}
            // a touch that turned into a scroll ends with no change event: the slider goes back to the size in use
            onPointerCancel={() => setSize(applied)}
            list={`${ids}-ticks`}
            aria-valuetext={t(`settings.textSize.${size}`)}
            className="h-8 min-w-0 flex-1 cursor-pointer accent-accent max-md:h-11"
            data-testid="text-size"
          />
          <datalist id={`${ids}-ticks`}>
            {TEXT_SIZES.map((x, i) => <option key={x} value={i} />)}
          </datalist>
          <span aria-hidden className="w-5 shrink-0 text-center text-xl text-muted">{glyph}</span>
        </div>
      }
      below={
        <p
          className="mt-1 text-reading leading-reading"
          style={ratio === 1 ? undefined : { fontSize: `calc(var(--text-reading) * ${ratio})`, lineHeight: `calc(var(--leading-reading) * ${ratio})` }}
          data-testid="text-size-sample"
        >
          <span className="font-medium">{t(`settings.textSize.${size}`)}</span>
          <span className="text-muted"> · {t('settings.textSize.sample')}</span>
        </p>
      }
    />
  )
}

/** 채팅 너비: 기본 or 넓게, as two segments of one radio group (the arrows move and pick). Saved at once; the page takes
 * it before the server answers (store/session.ts), and a refusal puts it back and says why. */
function ChatWidthRow() {
  const t = useT()
  const locale = useLocale()
  const value: ChatWidth = useMeStrict().user.prefs.chatWidth ?? 'default'
  const updatePrefs = useSession((s) => s.updatePrefs)
  const refs = useRef<(HTMLButtonElement | null)[]>([])
  const ids = useId()
  const pick = (w: ChatWidth) => {
    if (w === value) return
    void updatePrefs({ chatWidth: w }).catch((e) => toast({ level: 'error', text: errorText(e, locale, t('error.network')) }))
  }
  const onKeyDown = (e: React.KeyboardEvent, i: number) => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
    if (!step) return
    e.preventDefault()
    const j = (i + step + CHAT_WIDTHS.length) % CHAT_WIDTHS.length
    refs.current[j]?.focus()
    pick(CHAT_WIDTHS[j]!)
  }
  return (
    <SettingRow
      title={t('settings.chatWidth')}
      desc={t('settings.chatWidth.desc')}
      descId={`${ids}-desc`}
      testId="chat-width-row"
      control={
        <div role="radiogroup" aria-label={t('settings.chatWidth')} aria-describedby={`${ids}-desc`} className="inline-flex shrink-0 rounded-lg border border-ink/8 bg-ink/4 p-0.5" data-testid="chat-width">
          {CHAT_WIDTHS.map((w, i) => {
            const on = value === w
            return (
              <button
                key={w}
                ref={(el) => { refs.current[i] = el }}
                type="button"
                role="radio"
                aria-checked={on}
                tabIndex={on ? 0 : -1}
                onClick={() => pick(w)}
                onKeyDown={(e) => onKeyDown(e, i)}
                className={clsx('h-8 min-w-16 rounded-md px-3 text-sm whitespace-nowrap transition-colors', on ? 'bg-surface font-medium text-ink shadow-sm' : 'text-muted hover:text-ink')}
                data-testid={`chat-width-${w}`}
              >
                {t(`settings.chatWidth.${w}`)}
              </button>
            )
          })}
        </div>
      }
    />
  )
}
