// 테마 in Settings › 화면 (docs/decisions/20261211-settings-groups-appearance.md): three cards, each a small picture of
// the app in that look (a sidebar, a question bubble, answer lines and the message box), so a person who does not know
// the words "light" and "dark" sees what they get. The pictures are shapes in fixed neutral colours (the same in both
// looks of the app: a dark card stays dark on a light page), with the accent from the token as the send dot; 시스템 is
// the light picture with its right part dark. One radio group: one tab stop, the arrows move and pick (as a radio group
// does), Home and End go to the first and the last; picking saves at once (store/session.ts setTheme).
import clsx from 'clsx'
import { useRef } from 'react'
import type { Theme } from '@mycel/shared/api'
import { useT } from '../../i18n'

export const THEMES: readonly Theme[] = ['system', 'light', 'dark']

/** the picture's colours: canvas, sidebar, lines, bubble, message box (neutral, not a brand's) */
const LOOK = {
  light: { canvas: '#fbfbfa', side: '#f0efec', line: '#dad7d1', bubble: '#e9e6e0', box: '#ffffff', edge: '#d9d6d0' },
  dark: { canvas: '#151413', side: '#1e1c1b', line: '#3b3835', bubble: '#2b2826', box: '#1f1d1b', edge: '#3a3734' },
} as const

function Picture({ look }: { look: 'light' | 'dark' }) {
  const c = LOOK[look]
  return (
    <span className="absolute inset-0" style={{ background: c.canvas }}>
      {/* the sidebar and its rows */}
      <span className="absolute inset-y-0 left-0 w-[28%]" style={{ background: c.side }}>
        {[16, 30, 42, 54].map((top, i) => (
          <span key={top} className="absolute left-[14%] h-[6%] rounded-full" style={{ top: `${top}%`, width: i === 0 ? '60%' : '72%', background: c.line }} />
        ))}
      </span>
      {/* the question bubble on the right, two answer lines under it */}
      <span className="absolute top-[12%] right-[8%] h-[13%] w-[30%] rounded-full" style={{ background: c.bubble }} />
      <span className="absolute top-[36%] left-[36%] h-[6%] w-[48%] rounded-full" style={{ background: c.line }} />
      <span className="absolute top-[48%] left-[36%] h-[6%] w-[36%] rounded-full" style={{ background: c.line }} />
      {/* the message box with the send dot */}
      <span className="absolute right-[7%] bottom-[10%] left-[34%] h-[17%] rounded-md border" style={{ background: c.box, borderColor: c.edge }}>
        <span className="absolute top-1/2 right-[5%] aspect-square h-[52%] -translate-y-1/2 rounded-full bg-accent" />
      </span>
    </span>
  )
}

export function ThemeCards({ value, onChange, labelledBy }: { value: Theme; onChange: (theme: Theme) => void; labelledBy?: string }) {
  const t = useT()
  const refs = useRef<(HTMLButtonElement | null)[]>([])
  const pick = (i: number) => {
    const x = THEMES[(i + THEMES.length) % THEMES.length]!
    refs.current[THEMES.indexOf(x)]?.focus()
    if (x !== value) onChange(x)
  }
  const onKeyDown = (e: React.KeyboardEvent, i: number) => {
    const to = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? i + 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? THEMES.length - 1 : null
    if (to === null) return
    e.preventDefault()
    pick(to)
  }
  return (
    <div role="radiogroup" aria-label={labelledBy ? undefined : t('settings.theme')} aria-labelledby={labelledBy} className="grid grid-cols-3 gap-3 max-sm:gap-2" data-testid="theme-cards">
      {THEMES.map((x, i) => {
        const on = value === x
        return (
          <button
            key={x}
            ref={(el) => { refs.current[i] = el }}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={on ? 0 : -1}
            onClick={() => { if (!on) onChange(x) }}
            onKeyDown={(e) => onKeyDown(e, i)}
            className={clsx(
              'group/theme flex min-w-0 flex-col gap-2 rounded-xl border p-2 text-left transition-colors focus-visible:outline-offset-2',
              on ? 'border-transparent bg-accent-soft ring-2 ring-accent' : 'border-ink/8 bg-ink/2 hover:border-ink/16 hover:bg-hover',
            )}
            data-testid={`theme-${x}`}
          >
            <span aria-hidden className="relative block aspect-[16/10] w-full overflow-hidden rounded-lg border border-ink/8">
              {x === 'system' ? (
                <>
                  <Picture look="light" />
                  {/* the right part in the dark look: the system decides which one shows */}
                  <span className="absolute inset-0 [clip-path:polygon(58%_0,100%_0,100%_100%,42%_100%)]"><Picture look="dark" /></span>
                </>
              ) : <Picture look={x} />}
            </span>
            <span className={clsx('block px-0.5 pb-0.5 text-center text-sm leading-snug break-keep', on ? 'font-medium text-ink' : 'text-muted group-hover/theme:text-ink')}>{t(`settings.theme.${x}`)}</span>
          </button>
        )
      })}
    </div>
  )
}
