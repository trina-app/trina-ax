// One look for every quiet way to move in the step-up and its setup (StepUp.tsx, AuthenticatorSetup.tsx, Sms.tsx): the
// other ways to confirm, "Choose another way", "Previous step". Plain words with a muted icon (the accent is the main
// button's alone), a full-width row that takes taps from 40px (44px on a phone), so the links of one screen never differ.
import type { ReactNode } from 'react'

export function FlowLink({ icon, label, onClick, testId }: { icon: ReactNode; label: string; onClick: () => void; testId: string }) {
  return (
    <button type="button" onClick={onClick} className="-mx-2 flex min-h-10 w-[calc(100%+1rem)] items-center gap-2 rounded-lg px-2 text-left text-sm text-ink transition hover:bg-hover max-md:min-h-11 [&>svg]:text-muted" data-testid={testId}>
      {icon}<span className="min-w-0 flex-1">{label}</span>
    </button>
  )
}
