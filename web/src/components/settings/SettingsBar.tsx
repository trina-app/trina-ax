// The right side of a Settings section's phone bar (SettingsDialog.tsx, phone/PhonePageBar.tsx): a section puts its one
// action there (Memory's "+"), like the iPhone's Settings. On a computer, or before the bar is there, nothing shows: the
// section keeps its own button for that.
import { createContext, useContext, useEffect, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

export const SettingsBarSlot = createContext<HTMLElement | null>(null)

/** `children` in the open section's phone bar, when there is one. */
export function SettingsBarAction({ children }: { children: ReactNode }) {
  const slot = useContext(SettingsBarSlot)
  return slot ? createPortal(children, slot) : null
}

/** Whether the section has the phone bar's action place (a phone): the section then leaves out its own button. */
export const useSettingsBar = () => useContext(SettingsBarSlot) !== null

/** A section's way to keep the dialog open against a stray click beside it or Esc while something is under way there
 * (Connectors: a Google sign-in waiting for its confirm step, which closing would lose); its ✕, a tab and Back still
 * leave. */
export const SettingsHold = createContext<(on: boolean) => void>(() => {})

/** A page that is not just for this person (a team connection's page in Settings, which the team set up and an admin
 * manages: QA 2026-12-07 saw "Just for you" over a team program) says so: the line over the page then reads "Set up by
 * the team". Set on mount, cleared on unmount. */
export const SettingsTeamPage = createContext<(on: boolean) => void>(() => {})

/** Mark this page as the team's while it is shown (see SettingsTeamPage). */
export function useSettingsTeamPage(on: boolean) {
  const set = useContext(SettingsTeamPage)
  useEffect(() => {
    if (!on) return
    set(true)
    return () => set(false)
  }, [on, set])
}
