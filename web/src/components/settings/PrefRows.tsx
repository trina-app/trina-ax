// The look of Settings › Notifications (docs/DECISIONS.md "대화방 알림 설정"): sections under a heading, each one group
// card (SettingsGroup.tsx, docs/decisions/20261211-settings-groups-appearance.md) with one row per setting: its name, a
// short line under it and the control on the right (a switch stays on the right on a phone too).
import clsx from 'clsx'
import type { ReactNode } from 'react'
import { SettingRow } from './SettingRow'
import { SettingsGroup } from './SettingsGroup'

/** A group of settings: a heading (h3: the page's own title is the h2), its line, and its rows in one group card. */
export function PrefSection({ title, desc, children, testId, className }: { title: ReactNode; desc?: ReactNode; children: ReactNode; testId?: string; className?: string }) {
  return (
    <section className={clsx('pt-2', className)} data-testid={testId}>
      <h3 className="text-title-sm font-semibold">{title}</h3>
      {desc && <p className="mt-1 text-meta text-muted">{desc}</p>}
      <SettingsGroup className="mt-3">{children}</SettingsGroup>
    </section>
  )
}

/** One setting: the shared settings row (SettingRow.tsx) with its control on the right on a phone too. */
export function PrefRow(props: { id: string; title: ReactNode; desc?: ReactNode; control?: ReactNode; below?: ReactNode; testId?: string; attrs?: Record<string, string> }) {
  return <SettingRow inline belowFull {...props} />
}
