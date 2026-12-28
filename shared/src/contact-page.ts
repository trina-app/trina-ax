// The website's contact page: where paid plans start ("Talk to us", owner decision 2026-12-22: no self-serve checkout).
// A Free team that reaches a limit, its plan card and the desktop app's "this account already used its free team" open
// it instead of the console's checkout (docs/AGENTS/plan/20261222-0012-contact-led-upgrade.md). English is the site's
// root (/contact; /en/contact does not exist), every other language of the app has its own path.

const SITE = 'https://ax.trina.app'
const LANGS = ['ko', 'ja', 'id', 'es', 'zh'] as const

/** The contact page in `locale` (an app language, or a tag such as "ko-KR"); English for anything else. */
export function contactPageUrl(locale?: string | null): string {
  const lang = String(locale ?? '').toLowerCase().split(/[-_]/)[0]
  return (LANGS as readonly string[]).includes(lang!) ? `${SITE}/${lang}/contact` : `${SITE}/contact`
}

/** Is `url` the contact page (any language)? A plan link that is labelled "Talk to us" rather than "Manage plan". */
export function isContactPageUrl(url: unknown): boolean {
  if (typeof url !== 'string') return false
  return url === contactPageUrl('en') || LANGS.some((l) => url === contactPageUrl(l))
}
