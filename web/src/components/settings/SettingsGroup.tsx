// A group of settings as one quiet card (docs/decisions/20261211-settings-groups-appearance.md; docs/DESIGN-SYSTEM.md
// "Settings group"): `rounded-xl`, an edge of the ink at 8%, a background of the ink at 2%, its rows divided by the ink at
// 6%. Its rows (SettingRow.tsx) read the group and lay themselves out as a grid: the name and its line on the left, the
// control on the right from 512px of the card's own width (a container query, so a narrow settings pane or a phone
// stacks the control under the name), a switch on the right at any width. Every direct child gets the card's 16px side
// padding, so a block that is not a SettingRow (a list of rooms, a radio group) lines up with the rows.
import clsx from 'clsx'
import { createContext, useContext, type ReactNode } from 'react'

const InGroup = createContext(false)

/** Whether a settings row is inside a SettingsGroup (its look: the group's padding and dividers, no hairline of its own). */
export const useInSettingsGroup = () => useContext(InGroup)

/** The card's look, for a block drawn like one that is not a list of SettingRows. */
export const settingsGroupCls = 'rounded-xl border border-ink/8 bg-ink/2'

export function SettingsGroup({ children, testId, className, label, labelledBy }: { children: ReactNode; testId?: string; className?: string; label?: string; labelledBy?: string }) {
  return (
    <div
      className={clsx('@container divide-y divide-ink/6 [&>*]:px-4', settingsGroupCls, className)}
      role={label || labelledBy ? 'group' : undefined}
      aria-label={label}
      aria-labelledby={labelledBy}
      data-settings-group=""
      data-testid={testId}
    >
      <InGroup.Provider value>{children}</InGroup.Provider>
    </div>
  )
}
