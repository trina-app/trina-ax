// A page with one decision on it, opened by an outside app in a tab of its own (the browser-ask page, the connector
// consent page): like an OAuth consent screen, only the brand mark and a card, no sidebar or chat list (real-Chrome QA
// walk, 2026-12-19). The routes stay signed-in ones (App.tsx), outside <Layout />. Its own area scrolls (the window
// does not on every device), so a page can keep its buttons on the bottom edge (ConnectorConsent's sticky row).
// From 640px the card sits in the middle; on a phone it has no frame and starts near the top, as AuthFrame does.
// ConnectorConsent's sticky row reaches the edges with negative margins that match the card's p-6 and, on a phone, the
// main's px-4 py-10: change those paddings and that row together.
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { PRODUCT } from '@mycel/shared'
import { useT } from '../i18n'

/** Under the card once the page is over (answered, expired, refused): with no sidebar or tab bar, the way into the app. */
export function HomeLink({ testId }: { testId: string }) {
  const t = useT()
  return <Link to="/" className="mt-4 inline-flex min-h-11 items-center self-center text-sm text-muted hover:text-ink" data-testid={testId}>{t('notFound.home')}</Link>
}

export function FocusFrame({ children, testId, footer }: { children: ReactNode; testId?: string; footer?: ReactNode }) {
  return (
    <div className="h-full overflow-y-auto bg-canvas [scroll-padding-bottom:6rem]" data-testid={testId}>
      <main className="mx-auto flex min-h-full w-full max-w-lg flex-col px-4 py-10 sm:justify-center max-sm:pt-[max(2rem,6vh)]">
        <p className="mb-6 flex items-center justify-center gap-2 text-xl font-semibold tracking-tight">
          <img src="/favicon.svg" alt="" aria-hidden className="size-7 rounded-lg dark:ring-1 dark:ring-line" />
          {PRODUCT.displayName}
        </p>
        <div className="rounded-2xl border border-line bg-surface p-6 shadow-[var(--c-shadow)] max-sm:rounded-none max-sm:border-0 max-sm:bg-transparent max-sm:p-0 max-sm:shadow-none">
          {children}
        </div>
        {footer}
      </main>
    </div>
  )
}
